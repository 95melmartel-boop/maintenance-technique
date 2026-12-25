/** URLs blob: d'un écran. Toutes révoquées quand l'écran est quitté (aucune fuite mémoire). */
export class UrlScope {
  private urls: string[] = [];
  url(blob: Blob): string {
    const u = URL.createObjectURL(blob);
    this.urls.push(u);
    return u;
  }
  revokeAll(): void {
    for (const u of this.urls) URL.revokeObjectURL(u);
    this.urls = [];
  }
  get size(): number {
    return this.urls.length;
  }
}
