export const YRENDAGUE_URL='https://www.yrendague.com.py/api/cotizaciones.json';
export const BRANCH='Nueva Esperanza';

export function parseYrendague(data) {
  const branch=data?.data?.find(b=>b.name?.trim().toLowerCase()===BRANCH.toLowerCase());
  if(!branch || data.success!==true || !Number.isFinite(Date.parse(data.lastUpdated))) throw Error('Agência ou data indisponível');
  const pairs={};
  for(const row of [...branch.currencies,...(branch.crossPairs||[])]) {
    const key=({USD:'USD_PYG',BRL:'BRL_PYG',EUR:'EUR_PYG','USD/BRL':'USD_BRL'})[row.code];
    const {rawBuy:buy,rawSell:sell}=row;
    if(key && Number.isFinite(buy)&&Number.isFinite(sell)&&buy>0&&sell>=buy)
      pairs[key]={buy,sell,mid:(buy+sell)/2,source:'yrendague'};
  }
  if(!pairs.USD_PYG||!pairs.BRL_PYG) throw Error('Cotação incompleta');
  return {source:'yrendague',branch:BRANCH,updatedAt:data.lastUpdated,pairs};
}
