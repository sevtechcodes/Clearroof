/**
 * Shrink a photo in the browser before upload: longest side 2000 px, JPEG quality 0.85.
 * A 6 MB phone photo becomes ~0.5 MB, so a whole visit fits in one request (Cloud Run caps
 * requests at 32 MB) and browsers that can decode HEIC (Safari) send a normal JPEG.
 * Files the browser cannot decode are returned unchanged (the server then decides).
 */
export async function shrinkPhoto(file: File, max = 2000, quality = 0.85): Promise<File> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.type === "image/jpeg" && file.size < 1.5e6) return file;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", quality));
    if (!blob) return file;
    const name = file.name.replace(/\.[^.]+$/, "") + ".jpg";
    return new File([blob], name, { type: "image/jpeg", lastModified: file.lastModified });
  } catch {
    return file;
  }
}

export const shrinkAll = (files: File[]) => Promise.all(files.map((f) => shrinkPhoto(f)));
