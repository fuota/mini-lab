export type ApiImage = { mediaType: string; data: string };

const toBase64 = (buf: ArrayBuffer): string => {
  let s = "";
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

export async function fileToApiImage(file: File, maxSide = 1600): Promise<ApiImage> {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bmp.width * k));
    canvas.height = Math.max(1, Math.round(bmp.height * k));
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff"; // a transparent PNG would otherwise turn black as a JPEG
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob: Blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("encode failed"))), "image/jpeg", 0.85));
    return { mediaType: "image/jpeg", data: toBase64(await blob.arrayBuffer()) };
  } catch {
    if (file.size > 5_000_000) throw new Error(`${file.name}: could not read this image and it is too large to send as is`);
    return { mediaType: file.type || "image/png", data: toBase64(await file.arrayBuffer()) };
  }
}
