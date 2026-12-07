import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

let pdfjsPromise = null;

const MAX_PDF_BYTES = 15 * 1024 * 1024;
const MAX_PDF_PAGES = 100;

async function getPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist/build/pdf.min.mjs')
      .then(lib => {
        if (lib.GlobalWorkerOptions) {
          lib.GlobalWorkerOptions.workerSrc = workerSrc;
        }
        return lib;
      })
      .catch(err => {
        pdfjsPromise = null;
        throw err;
      });
  }
  return pdfjsPromise;
}

function groupPageItemsIntoLines(items = []) {
  const buckets = new Map();
  const yKeys = [];
  for (const item of items) {
    const str = String(item?.str || '').trim();
    if (!str) continue;
    const x = Number(item.transform?.[4] ?? 0);
    const y = Number(item.transform?.[5] ?? 0);
    const width = Number(item.width ?? 0);
    const approxBucket = Math.round(y / 4);
    let row = null;
    for (let k = approxBucket - 1; k <= approxBucket + 1; k++) {
      const cand = buckets.get(k);
      if (cand && Math.abs(cand.y - y) <= 3) {
        row = cand;
        break;
      }
    }
    if (!row) {
      row = { y, cells: [] };
      buckets.set(approxBucket, row);
      yKeys.push(row);
    }
    row.cells.push({ text: str, x, width });
  }

  yKeys.sort((a, b) => b.y - a.y);

  return yKeys.map(row => {
    row.cells.sort((a, b) => a.x - b.x);
    let lineText = '';
    for (let i = 0; i < row.cells.length; i++) {
      const cell = row.cells[i];
      if (i > 0) {
        const prev = row.cells[i - 1];
        const gap = cell.x - (prev.x + prev.width);
        lineText += gap > 14 ? '\t' : ' ';
      }
      lineText += cell.text;
    }
    return {
      text: lineText.trim(),
      cells: row.cells
    };
  }).filter(row => row.text.length > 0);
}

/**
 * Extracts text and X-positioned visual lines from a PDF statement (supports password-protected PDFs).
 */
export async function extractPdfStatement(file, { password = '' } = {}) {
  if (file?.size > MAX_PDF_BYTES) {
    throw new Error('Arquivo PDF excede o limite de 15 MB.');
  }

  let loadingTask = null;
  let pdf = null;
  try {
    const buffer = file instanceof Uint8Array
      ? file
      : new Uint8Array(await file.arrayBuffer());
    if (buffer.byteLength > MAX_PDF_BYTES) {
      throw new Error('Arquivo PDF excede o limite de 15 MB.');
    }

    const pdfjs = await getPdfJs();
    loadingTask = pdfjs.getDocument({
      data: buffer,
      password: password || undefined
    });
    pdf = await loadingTask.promise;

    const totalPages = Math.min(pdf.numPages, MAX_PDF_PAGES);
    const allLines = [];
    const pageTexts = [];
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      try {
        const textContent = await page.getTextContent();
        const lines = groupPageItemsIntoLines(textContent.items);
        allLines.push(...lines);
        pageTexts.push(lines.map(l => l.text).join('\n'));
      } finally {
        page.cleanup?.();
      }
    }

    return {
      text: pageTexts.join('\n').trim(),
      pages: pdf.numPages,
      lines: allLines
    };
  } catch (err) {
    if (err?.name === 'PasswordException') {
      const e = new Error(
        err.code === 2
          ? 'Senha do PDF incorreta. Tente novamente.'
          : 'Este extrato PDF está protegido por senha. Digite a senha para desbloquear.'
      );
      e.code = 'PDF_PASSWORD_REQUIRED';
      throw e;
    }
    throw new Error('Não foi possível ler o arquivo PDF: ' + (err?.message || 'erro desconhecido'));
  } finally {
    await pdf?.destroy?.().catch(() => {});
    await loadingTask?.destroy?.().catch(() => {});
  }
}
