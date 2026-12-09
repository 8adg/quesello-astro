import QRCode from 'qrcode';
import { STAMPAR_PUBLIC_BASE_URL } from './stamparSupabase.js';

function withPhysicalSizeMm(svgString, sizeMm = 30) {
  return svgString.replace(
    '<svg ',
    `<svg width="${sizeMm}mm" height="${sizeMm}mm" `
  );
}

export function buildStampQrPayload(token) {
  const cleanToken = String(token || '').trim().toUpperCase();
  return `${STAMPAR_PUBLIC_BASE_URL}/${cleanToken}`;
}

export async function downloadStampQrSvg(token, sizeMm = 30) {
  const cleanToken = String(token || '').trim().toUpperCase();
  const targetUrl = buildStampQrPayload(cleanToken);
  const rawSvg = await QRCode.toString(targetUrl, {
    type: 'svg',
    errorCorrectionLevel: 'M',
    margin: 1,
    color: {
      dark: '#171717',
      light: '#ffffff',
    },
  });
  const svg = withPhysicalSizeMm(rawSvg, sizeMm);
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `stampar-${sizeMm}x${sizeMm}mm-${cleanToken}.svg`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
