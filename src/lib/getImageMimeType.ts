export function getImageMimeType(path: string): string {
  const cleanPath = path.split("?")[0].toLowerCase();
  if (cleanPath.endsWith(".webp")) return "image/webp";
  if (cleanPath.endsWith(".png")) return "image/png";
  if (cleanPath.endsWith(".svg")) return "image/svg+xml";
  return "image/jpeg";
}
