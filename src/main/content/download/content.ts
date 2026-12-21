interface DownloadContent {
  title: string;
  ready: string;
  proof: string;
  downloadLink: string;
  requestAnotherCopy: string;
}

export const en = (documentName: string): DownloadContent => ({
  title: `Download your ${documentName}`,
  ready: `Your ${documentName} is ready to download.`,
  proof: `You can use your ${documentName} as proof of your divorce. Keep a copy somewhere safe.`,
  downloadLink: `Download your ${documentName} (PDF)`,
  requestAnotherCopy: 'Request another copy',
});

export const cy = en;
