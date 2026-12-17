import type { DepositStatus } from '../types/event.ts';
import { formatCurrency } from './revenue.ts';

export interface ConfirmationCardData {
  id: string;
  name: string;
  tierName: string;
  partySize: number;
  estimatedTotal: number;
  position: number;
  depositAmount: number;
  depositStatus: DepositStatus;
  txRef?: string;
}

export interface ConfirmationEventMeta {
  title?: string;
  dateLabel?: string;
  timeLabel?: string;
  venueNeighborhood?: string;
  entryPolicy?: string;
}

export function isConfirmationVerified(
  confirmation: Pick<ConfirmationCardData, 'depositStatus'> | null | undefined
): boolean {
  return confirmation?.depositStatus === 'paid';
}

export function getConfirmationFilename(
  confirmation: Pick<ConfirmationCardData, 'position' | 'txRef'>
): string {
  const safeRef = (confirmation.txRef || '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 24);
  return safeRef
    ? `nocturne-confirmation-${confirmation.position}-${safeRef}.png`
    : `nocturne-confirmation-${confirmation.position}.png`;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawNocturneMark(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  ctx.save();
  drawRoundedRect(ctx, x, y, size, size, size * 0.22);
  ctx.fillStyle = '#09090B';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const s = size / 64;
  // Left stem (#F4F4F0)
  ctx.fillStyle = '#F4F4F0';
  drawRoundedRect(ctx, x + 15 * s, y + 14 * s, 9 * s, 36 * s, 2 * s);
  ctx.fill();

  // Right stem (#F4F4F0)
  drawRoundedRect(ctx, x + 40 * s, y + 14 * s, 9 * s, 36 * s, 2 * s);
  ctx.fill();

  // Diagonal amber slash (#F59E0B)
  ctx.beginPath();
  ctx.moveTo(x + 15 * s, y + 14 * s);
  ctx.lineTo(x + 25.5 * s, y + 14 * s);
  ctx.lineTo(x + 49 * s, y + 50 * s);
  ctx.lineTo(x + 38.5 * s, y + 50 * s);
  ctx.closePath();
  ctx.fillStyle = '#F59E0B';
  ctx.fill();
  ctx.restore();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 2
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (lines.length === maxLines && words.length > 0) {
    let last = lines[maxLines - 1];
    while (ctx.measureText(last).width > maxWidth && last.length > 4) {
      last = `${last.slice(0, -2)}…`;
    }
    lines[maxLines - 1] = last;
  }
  return lines;
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let clipped = text;
  while (clipped.length > 3 && ctx.measureText(`${clipped}…`).width > maxWidth) {
    clipped = clipped.slice(0, -1);
  }
  return `${clipped}…`;
}

export async function renderConfirmationPassDataUrl(
  confirmation: ConfirmationCardData,
  eventMeta?: ConfirmationEventMeta
): Promise<string | null> {
  if (!isConfirmationVerified(confirmation)) {
    return null;
  }
  if (typeof document === 'undefined') {
    return null;
  }

  try {
    if ('fonts' in document && document.fonts?.ready) {
      await Promise.race([
        document.fonts.ready,
        new Promise((resolve) => window.setTimeout(resolve, 1200)),
      ]);
    }
  } catch {
    // Proceed cleanly with system fallback fonts if font loading settles late
  }

  const width = 1200;
  const height = 700;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const displayFont = '"Bricolage Grotesque", ui-sans-serif, system-ui, sans-serif';
  const bodyFont = '"DM Sans", ui-sans-serif, system-ui, sans-serif';
  const monoFont = '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace';

  // Canvas backdrop
  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, width, height);

  // Subtle amber radial highlight top-right
  const glow = ctx.createRadialGradient(width * 0.85, 90, 20, width * 0.85, 90, 560);
  glow.addColorStop(0, 'rgba(245, 158, 11, 0.16)');
  glow.addColorStop(0.6, 'rgba(245, 158, 11, 0.04)');
  glow.addColorStop(1, 'rgba(9, 9, 11, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // Subtle green radial accent top-left behind verified badge
  const greenGlow = ctx.createRadialGradient(140, 180, 10, 140, 180, 320);
  greenGlow.addColorStop(0, 'rgba(34, 197, 94, 0.12)');
  greenGlow.addColorStop(1, 'rgba(9, 9, 11, 0)');
  ctx.fillStyle = greenGlow;
  ctx.fillRect(0, 0, width, height);

  // Main pass card
  const cardX = 48;
  const cardY = 44;
  const cardW = width - 96;
  const cardH = height - 88;
  const notchY = 432;

  ctx.save();
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 26);
  ctx.fillStyle = '#121215';
  ctx.fill();
  ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  // Subtle top brand bar inside card
  const innerX = cardX + 56;
  const innerRight = cardX + cardW - 56;
  const innerW = innerRight - innerX;

  drawNocturneMark(ctx, innerX, cardY + 42, 48);

  ctx.fillStyle = '#F4F4F0';
  ctx.font = `700 26px ${displayFont}`;
  ctx.textBaseline = 'middle';
  ctx.fillText((eventMeta?.title || 'NOCTURNE').toUpperCase(), innerX + 64, cardY + 67);

  const eventSubtitle = [
    eventMeta?.dateLabel,
    eventMeta?.venueNeighborhood,
  ]
    .filter(Boolean)
    .join('  ·  ');

  ctx.textAlign = 'right';
  ctx.fillStyle = '#A1A1AA';
  ctx.font = `500 18px ${bodyFont}`;
  ctx.fillText(
    fitText(ctx, eventSubtitle || 'Verified Waitlist Confirmation', 480),
    innerRight,
    cardY + 67
  );
  ctx.textAlign = 'left';

  // Hairline below header
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(innerX, cardY + 114);
  ctx.lineTo(innerRight, cardY + 114);
  ctx.stroke();

  // Verified check icon + title
  const badgeCenterX = innerX + 22;
  const badgeCenterY = cardY + 174;
  ctx.save();
  ctx.beginPath();
  ctx.arc(badgeCenterX, badgeCenterY, 21, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(34, 197, 94, 0.14)';
  ctx.fill();
  ctx.strokeStyle = '#22C55E';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(badgeCenterX - 8, badgeCenterY + 1);
  ctx.lineTo(badgeCenterX - 2, badgeCenterY + 7);
  ctx.lineTo(badgeCenterX + 9, badgeCenterY - 6);
  ctx.strokeStyle = '#22C55E';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = '#F4F4F0';
  ctx.font = `700 38px ${displayFont}`;
  ctx.textBaseline = 'middle';
  ctx.fillText('You are verified on the waitlist', innerX + 60, badgeCenterY + 1);

  // Guest name & position line
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#D4D4D8';
  ctx.font = `400 24px ${bodyFont}`;
  const introText = `Thanks, ${confirmation.name}. Your spot is confirmed at `;
  const introFitted = fitText(ctx, introText, innerW - 140);
  ctx.fillText(introFitted, innerX, cardY + 252);

  const introWidth = ctx.measureText(introFitted).width;
  ctx.fillStyle = '#F59E0B';
  ctx.font = `600 25px ${monoFont}`;
  ctx.fillText(`#${confirmation.position}`, innerX + introWidth, cardY + 252);

  // Ref line
  ctx.fillStyle = '#A1A1AA';
  ctx.font = `400 20px ${bodyFont}`;
  const refPrefix = 'Birr Gate Ref: ';
  ctx.fillText(refPrefix, innerX, cardY + 298);
  const refPrefixWidth = ctx.measureText(refPrefix).width;
  ctx.fillStyle = '#F4F4F0';
  ctx.font = `500 20px ${monoFont}`;
  const refText = confirmation.txRef || 'Verified';
  const refLines = wrapTextLines(ctx, refText, innerW - refPrefixWidth, 1);
  ctx.fillText(refLines[0] || refText, innerX + refPrefixWidth, cardY + 298);

  // Ticket-style perforated divider + notches
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([7, 7]);
  ctx.beginPath();
  ctx.moveTo(cardX + 24, notchY);
  ctx.lineTo(cardX + cardW - 24, notchY);
  ctx.stroke();
  ctx.restore();

  for (const [index, notchX] of [cardX, cardX + cardW].entries()) {
    const edgeOffset = index === 0 ? -2 : 2;
    ctx.save();
    ctx.beginPath();
    if (index === 0) {
      ctx.arc(notchX, notchY, 16, -Math.PI / 2, Math.PI / 2, false);
      ctx.lineTo(notchX + edgeOffset, notchY + 16);
      ctx.lineTo(notchX + edgeOffset, notchY - 16);
    } else {
      ctx.arc(notchX, notchY, 16, Math.PI / 2, (Math.PI * 3) / 2, false);
      ctx.lineTo(notchX + edgeOffset, notchY - 16);
      ctx.lineTo(notchX + edgeOffset, notchY + 16);
    }
    ctx.closePath();
    ctx.fillStyle = '#09090B';
    ctx.fill();

    ctx.beginPath();
    if (index === 0) {
      ctx.arc(notchX, notchY, 16, -Math.PI / 2, Math.PI / 2, false);
    } else {
      ctx.arc(notchX, notchY, 16, Math.PI / 2, (Math.PI * 3) / 2, false);
    }
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  // 3-column summary row
  const colY = notchY + 58;
  const colWidth = innerW / 3;
  const balanceRemaining = Math.max(
    0,
    confirmation.estimatedTotal - (confirmation.depositAmount || 50)
  );

  const columns = [
    {
      label: 'Requested Tier',
      value: `${confirmation.tierName} (${confirmation.partySize})`,
      valueColor: '#F4F4F0',
      font: `600 24px ${bodyFont}`,
    },
    {
      label: 'Birr Gate Deposit',
      value: `${confirmation.depositAmount || 50} ETB Paid`,
      valueColor: '#22C55E',
      font: `600 24px ${monoFont}`,
    },
    {
      label: 'Balance on Invite',
      value: formatCurrency(balanceRemaining),
      valueColor: '#F59E0B',
      font: `600 24px ${monoFont}`,
    },
  ];

  columns.forEach((col, index) => {
    const x = innerX + index * colWidth;
    ctx.fillStyle = '#A1A1AA';
    ctx.font = `500 17px ${bodyFont}`;
    ctx.fillText(col.label, x, colY);

    ctx.fillStyle = col.valueColor;
    ctx.font = col.font;
    ctx.fillText(fitText(ctx, col.value, colWidth - 28), x, colY + 42);
  });

  // Footer inside pass
  const footerY = cardY + cardH - 36;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(innerX, footerY - 30);
  ctx.lineTo(innerRight, footerY - 30);
  ctx.stroke();

  ctx.fillStyle = '#A1A1AA';
  ctx.font = `400 16px ${bodyFont}`;
  ctx.fillText(
    eventMeta?.entryPolicy || '21+ Entry · Strictly Guestlist',
    innerX,
    footerY
  );

  ctx.textAlign = 'right';
  ctx.fillStyle = '#71717A';
  ctx.font = `500 15px ${monoFont}`;
  ctx.fillText('VERIFIED BY BIRR GATE', innerRight, footerY);
  ctx.textAlign = 'left';

  return canvas.toDataURL('image/png');
}
