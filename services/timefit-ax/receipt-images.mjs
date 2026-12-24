import { execFile } from 'node:child_process';

const MAX_INPUT_PIXELS = 25_000_000;
const ORIENTATION_BUDGET_MS = 7_000;
const OCR_TIMEOUT_MS = 3_000;
const LABELS = ['거래명세서', '주류판매계산서', '공급받는자', '거래일자', '출고일자', '품명', '수량', '단가', '공급가액', '부가세', '금액', '합계'];

function tesseract(image, options, signal) {
  if (signal.aborted) return Promise.resolve('');
  return new Promise(resolve => {
    const child = execFile('tesseract', ['stdin', 'stdout', ...options], {
      encoding: 'utf8', maxBuffer: 128 * 1024, timeout: OCR_TIMEOUT_MS, killSignal: 'SIGKILL', signal,
      env: { ...process.env, OMP_THREAD_LIMIT: '1' },
    }, (error, stdout) => resolve(error ? '' : stdout));
    child.stdin.on('error', () => {});
    child.stdin.end(image);
  });
}

function textDirectionScore(tsv) {
  let characters = 0;
  let readableText = '';
  for (const row of tsv.split('\n')) {
    const [level, , , , , , , , , , confidence, text] = row.split('\t');
    if (level !== '5' || !text) continue;
    const letters = text.replace(/[^가-힣a-z]/gi, '');
    readableText += letters;
    if (Number(confidence) >= 65) characters += letters.length;
  }
  return characters + 12 * LABELS.filter(label => readableText.includes(label)).length;
}

async function chooseRotation(sharp, preview, signal) {
  const orientation = await tesseract(preview, ['--psm', '0', '--dpi', '160'], signal);
  const angle = Number(/^Rotate: (90|180|270)$/m.exec(orientation)?.[1] || 0);
  if (!angle) return 0;
  const confidence = Number(/^Orientation confidence: (\d+(?:\.\d+)?)$/m.exec(orientation)?.[1] || 0);
  if (confidence >= 15) return angle;

  const rotated = await sharp(preview).rotate(angle).jpeg({ quality: 94 }).toBuffer();
  const ocr = ['-l', 'kor+eng', '--psm', '11', '--dpi', '160', 'tsv'];
  const candidate = textDirectionScore(await tesseract(rotated, ocr, signal));
  const original = textDirectionScore(await tesseract(preview, ocr, signal));
  return candidate >= Math.max(20, original * 1.25) ? angle : 0;
}

function findRecipientNameCandidate(tsv) {
  const lines = new Map();
  for (const row of tsv.split('\n')) {
    const [level, , block, paragraph, line, , , , , , confidence, word] = row.split('\t');
    if (level !== '5' || !word) continue;
    const key = [block, paragraph, line].join('/');
    const reading = lines.get(key) || { text: '', confidence: 100 };
    reading.text += word;
    reading.confidence = Math.min(reading.confidence, Number(confidence));
    lines.set(key, reading);
  }
  const candidates = new Set();
  for (const reading of lines.values()) {
    const name = reading.text.normalize('NFKC');
    if (reading.confidence >= 75 && /^(?:주식회사|유한(?:책임)?회사|\(주\))[가-힣]{2,20}$/u.test(name)) {
      candidates.add(name);
    }
  }
  return candidates.size === 1 ? candidates.values().next().value : null;
}

async function detailFrames(sharp, image, width, height, signal) {
  const crops = [
    { region: 'upper_left', left: 0, top: 0, width: 0.58, height: 0.68 },
    { region: 'upper_right', left: 0.46, top: 0.08, width: 0.52, height: 0.42 },
  ];
  const frames = [];
  for (const crop of crops) {
    const content = await sharp(image)
      .extract({ left: Math.floor(width * crop.left), top: Math.floor(height * crop.top),
        width: Math.floor(width * crop.width), height: Math.floor(height * crop.height) })
      .sharpen()
      .jpeg({ quality: 94, chromaSubsampling: '4:4:4' }).toBuffer();
    frames.push({ content, contentType: 'image/jpeg', pageNumber: 1, region: crop.region });
  }
  if (width > height) {
    const header = frames.find(frame => frame.region === 'upper_right');
    const readingSignal = signal ?? AbortSignal.timeout(2 * OCR_TIMEOUT_MS);
    const tsv = await tesseract(header.content, ['-l', 'kor+eng', '--psm', '11', 'tsv'], readingSignal);
    const candidate = findRecipientNameCandidate(tsv);
    if (candidate && !readingSignal.aborted) {
      const heading = await sharp(image)
        .extract({ left: 0, top: 0, width, height: Math.floor(height * 0.37) })
        .resize({ width: 2600, withoutEnlargement: true }).jpeg().toBuffer();
      const labels = (await tesseract(heading, ['-l', 'kor+eng', '--psm', '11'], readingSignal)).replace(/[^가-힣]/g, '');
      if (labels.includes('판매계산서') && labels.includes('출고일자')) header.recipientNameCandidate = candidate;
    }
  }
  return frames;
}

export async function prepareReceiptFrames(images, { signal } = {}) {
  const { default: sharp } = await import('sharp');
  const orientationBudget = AbortSignal.timeout(ORIENTATION_BUDGET_MS);
  const orientationSignal = signal ? AbortSignal.any([signal, orientationBudget]) : orientationBudget;
  const frames = [];
  const pages = [];
  for (const [index, image] of images.entries()) {
    signal?.throwIfAborted();
    const decode = () => sharp(image.content, { limitInputPixels: MAX_INPUT_PIXELS }).autoOrient().flatten({ background: '#fff' });
    let rotation = 0;
    let rendered;
    try {
      if (!orientationSignal.aborted) {
        const preview = await decode().resize(1600, 1600, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 94 }).toBuffer();
        rotation = await chooseRotation(sharp, preview, orientationSignal);
      }
      rendered = await decode().rotate(rotation).resize(3600, 3600, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 93, chromaSubsampling: '4:4:4' }).toBuffer({ resolveWithObject: true });
    } catch {
      signal?.throwIfAborted();
      throw Object.assign(new Error('receipt_image_decode_failed'), { status: 422 });
    }
    const pageNumber = index + 1;
    const { width, height } = rendered.info;
    frames.push({ content: rendered.data, contentType: 'image/jpeg', pageNumber, region: 'full' });
    pages.push({ pageNumber, rotation, width, height });
    if (images.length === 1 && Math.min(width, height) >= 800) {
      frames.push(...await detailFrames(sharp, rendered.data, width, height, signal));
    }
  }
  return { frames, pages };
}
