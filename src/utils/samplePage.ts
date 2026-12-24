/**
 * Generates realistic synthetic scanned book/document photographs on HTML5 Canvas
 * so users can immediately test perspective crop, shadow cleanup, 2-page split,
 * and real Albanian OCR (including "ë" and "ç") without needing a camera handy.
 */

export async function generateSampleSinglePage(): Promise<{
  dataUrl: string;
  width: number;
  height: number;
}> {
  const W = 1240;
  const H = 1754;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  // Warm wooden desk background visible at edges (to showcase auto edge detection)
  const deskGrad = ctx.createLinearGradient(0, 0, W, H);
  deskGrad.addColorStop(0, '#4f4034');
  deskGrad.addColorStop(1, '#342a22');
  ctx.fillStyle = deskGrad;
  ctx.fillRect(0, 0, W, H);

  // Subtle paper sheet with slight margin & realistic drop shadow
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.rotate(-0.012);
  ctx.translate(-W / 2, -H / 2);

  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetX = 6;
  ctx.shadowOffsetY = 12;

  const px = 78;
  const py = 82;
  const pw = W - px * 2;
  const ph = H - py * 2;

  // Slightly aged warm paper with uneven lighting shadow across right/bottom corner
  const paperGrad = ctx.createRadialGradient(W * 0.28, H * 0.22, 120, W * 0.55, H * 0.65, H * 0.9);
  paperGrad.addColorStop(0, '#fbf8f1');
  paperGrad.addColorStop(0.55, '#f0eadb');
  paperGrad.addColorStop(1, '#c9bfa8');
  ctx.fillStyle = paperGrad;
  ctx.fillRect(px, py, pw, ph);
  ctx.restore();

  // Draw crisp Albanian book text on the page
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.rotate(-0.012);
  ctx.translate(-W / 2, -H / 2);

  ctx.fillStyle = '#1f2023';
  ctx.font = '600 24px Georgia, serif';
  ctx.fillText('KAPITULLI I PARË', 165, 220);

  ctx.strokeStyle = '#6c685f';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(165, 240);
  ctx.lineTo(1075, 240);
  ctx.stroke();

  ctx.font = 'bold 48px Georgia, serif';
  ctx.fillText('Historia e Shkronjave dhe e Librit', 165, 318);

  const paragraphs = [
    'Gjuha shqipe është një nga gjuhët më të veçanta të Evropës. Për shekuj me radhë, dijetarët dhe shkrimtarët tanë ruajtën dijen, kulturën dhe traditën përmes librave të shtypur me kujdes dhe dorëshkrimeve të çmuara.',
    'Sot, me ndihmën e teknologjisë së avancuar të skanimit dhe njohjes optike të karaktereve (OCR), çdo faqe e vjetër ose libër i shtypur mund të kthehet në tekst digjital të kërkueshëm brenda pak sekondash.',
    'Ky sistem i ri largon hijet e dhomës, rregullon perspektivën e faqes dhe dallon me saktësi të lartë shkronjat karakteristike shqipe si ë dhe ç, si edhe shenjat e pikësimit.',
    'Përdoruesi mund të skanojë shumë faqe radhazi, t’i redaktojë fjalët direkt krahas fotografisë origjinale dhe në fund ta eksportojë dokumentin si fajll teksti (.TXT), dokument Word (.DOCX) ose PDF të kërkueshëm.',
  ];

  ctx.font = '32px Georgia, serif';
  let y = 415;
  const maxW = 910;
  const lineH = 54;

  for (const para of paragraphs) {
    const words = para.split(' ');
    let line = '';
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > maxW) {
        ctx.fillText(line, 165, y);
        line = w;
        y += lineH;
      } else {
        line = test;
      }
    }
    if (line) {
      ctx.fillText(line, 165, y);
      y += lineH;
    }
    y += 38;
  }

  // Footnote & page number
  ctx.strokeStyle = '#999286';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(165, 1480);
  ctx.lineTo(440, 1480);
  ctx.stroke();

  ctx.font = 'italic 24px Georgia, serif';
  ctx.fillStyle = '#3b3c40';
  ctx.fillText('1. Shembull për testimin e pastrimit të hijeve dhe OCR në gjuhën shqipe.', 165, 1525);

  ctx.font = '26px Georgia, serif';
  ctx.fillStyle = '#4f4e4a';
  ctx.fillText('— 14 —', W / 2 - 42, 1605);

  ctx.restore();

  return {
    dataUrl: canvas.toDataURL('image/jpeg', 0.9),
    width: W,
    height: H,
  };
}

export async function generateSampleBookSpread(): Promise<{
  dataUrl: string;
  width: number;
  height: number;
}> {
  const W = 1800;
  const H = 1260;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  // Dark table background
  ctx.fillStyle = '#2d2824';
  ctx.fillRect(0, 0, W, H);

  const bx = 90;
  const by = 80;
  const bw = W - bx * 2;
  const bh = H - by * 2;

  // Book paper base
  ctx.fillStyle = '#f5f0e5';
  ctx.fillRect(bx, by, bw, bh);

  // Realistic spine shadow in the middle
  const spineGrad = ctx.createLinearGradient(W / 2 - 110, 0, W / 2 + 110, 0);
  spineGrad.addColorStop(0, 'rgba(60, 48, 35, 0)');
  spineGrad.addColorStop(0.45, 'rgba(55, 42, 30, 0.24)');
  spineGrad.addColorStop(0.5, 'rgba(30, 22, 14, 0.52)');
  spineGrad.addColorStop(0.55, 'rgba(55, 42, 30, 0.24)');
  spineGrad.addColorStop(1, 'rgba(60, 48, 35, 0)');
  ctx.fillStyle = spineGrad;
  ctx.fillRect(bx, by, bw, bh);

  const drawTextBlock = (x: number, title: string, paras: string[], pageNo: string) => {
    ctx.fillStyle = '#1d1e22';
    ctx.font = 'bold 34px Georgia, serif';
    ctx.fillText(title, x, 200);

    ctx.font = '26px Georgia, serif';
    let y = 275;
    const maxW = 630;
    for (const para of paras) {
      const words = para.split(' ');
      let line = '';
      for (const w of words) {
        const test = line ? `${line} ${w}` : w;
        if (ctx.measureText(test).width > maxW) {
          ctx.fillText(line, x, y);
          line = w;
          y += 44;
        } else {
          line = test;
        }
      }
      if (line) {
        ctx.fillText(line, x, y);
        y += 44;
      }
      y += 30;
    }

    ctx.font = '22px Georgia, serif';
    ctx.fillStyle = '#55524c';
    ctx.fillText(pageNo, x + 280, 1110);
  };

  drawTextBlock(
    165,
    'Udhëtimi i Dritës dhe Dijes',
    [
      'Kur hapim një libër të vjetër, faqja e majtë shpesh ka hije të errët pranë lidhjes së mesme. Përdorimi i funksionit për ndarjen në dy faqe e zgjidh këtë problem menjëherë.',
      'Pas ndarjes, secila faqe pastrohet veçmas nga hijet dhe bëhet gati për njohjen e saktë të shkronjave në gjuhën shqipe dhe gjuhë të tjera evropiane.',
    ],
    '22'
  );

  drawTextBlock(
    995,
    'Ruajtja e Dokumenteve Digjitale',
    [
      'Një arkiv i rregullt digjital kursen kohë dhe hapësirë. Çdo libër i skanuar mund të mbahet i organizuar në dosje të veçanta direkt brenda pajisjes tuaj.',
      'Nëse dëshironi ta ndani me kolegët ose ta redaktoni më tej në kompjuter, eksporti në Word (.DOCX) dhe në tekst (.TXT) ruan të gjitha shkronjat ë dhe ç pa asnjë gabim.',
    ],
    '23'
  );

  return {
    dataUrl: canvas.toDataURL('image/jpeg', 0.9),
    width: W,
    height: H,
  };
}
