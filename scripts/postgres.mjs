import path from 'node:path';
import {resolveDataFilePath,readStateFile,computeRevision} from '../mcp/storage.js';
import {install,ledgerFiles,transaction,putLedger,fetchLedger,closeDB} from '../mcp/postgres.js';
import {validateBackup} from '../js/utils/backup.js';
const mode=process.argv[2];
if(!['import','verify'].includes(mode))throw Error('Use import ou verify');
const primary=resolveDataFilePath();
const files=ledgerFiles(primary,process.env.KRONO_VAULTS_DIR||path.join(path.dirname(primary),'vaults'));
if(!files.length)throw Error('Nenhum arquivo de origem. Confira o volume antes de continuar.');
try{
  if(mode==='import')await install();
  for(const file of files){
    const {state,revision}=readStateFile(file);
    await transaction(file,async()=>{
      const row=await fetchLedger(file);
      if(!row&&mode==='import')await putLedger(file,state,revision);
      const result=await fetchLedger(file);
      if(!result||!validateBackup(result.payload)||computeRevision(result.payload)!==revision||result.revision!==revision)
        throw Error('Revisões divergentes. Nenhum cofre existente foi sobrescrito.');
    });
  }
  console.log('Cofres conferidos integralmente:',files.length);
}finally{await closeDB();}
