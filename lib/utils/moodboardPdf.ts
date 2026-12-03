export async function readMoodboardPdfMetadata(data: ArrayBuffer): Promise<string | null> {
  const { GlobalWorkerOptions, getDocument } = await import("pdfjs-dist");
  GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).href;
  const task = getDocument({ data: new Uint8Array(data) });

  try {
    const pdf = await task.promise;
    const { info, metadata } = await pdf.getMetadata();
    const moodboardData = (info as { moodboardData?: unknown }).moodboardData;
    return typeof moodboardData === "string"
      ? moodboardData
      : metadata?.get("jspdf:metadata") ?? null;
  } finally {
    await task.destroy();
  }
}
