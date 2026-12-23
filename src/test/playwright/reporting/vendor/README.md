# Odhín reporter archive

This test-only archive contains the [npm Odhín 1.1.8 release](https://www.npmjs.com/package/odhin-reports-playwright/v/1.1.8) with a reduced `dependencies` list. All other files, including the MIT license and dashboard assets, come from the release. Yarn applies the existing EXUI patch to this archive at install time.

The manifest keeps the imports used by the reporter and its optional report server. This removes unused dependencies such as Axios, HTML Minifier, Static Server and the older Puppeteer tree brought in by `node-html-to-image`. Yarn patches apply after dependency resolution, so the archive supplies the reduced manifest before Yarn resolves the graph. The patch descriptor includes the browser workspace locator so that Yarn's recursive audit can resolve the underlying archive and scan its npm dependencies.

From this directory, rebuild the archive from the published release. The script verifies the npm SHA-512 integrity before writing the output.

```sh
curl -fsS https://registry.npmjs.org/odhin-reports-playwright/-/odhin-reports-playwright-1.1.8.tgz -o /tmp/odhin-upstream-1.1.8.tgz
python3 repack-odhin.py /tmp/odhin-upstream-1.1.8.tgz odhin-reports-playwright-1.1.8.tgz
```
