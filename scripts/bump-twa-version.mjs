import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const versionPath = path.join(root, 'public', 'version.json');
const twaPath = path.join(root, 'twa-manifest.json');
const libVersionPath = path.join(root, 'src', 'lib', 'version.ts');

const rawTag = process.env.RELEASE_TAG || process.argv[2] || '';
const cleanTag = rawTag.replace(/^refs\/tags\//, '').replace(/^v/i, '').trim();

const versionData = JSON.parse(fs.readFileSync(versionPath, 'utf8'));
const twaData = JSON.parse(fs.readFileSync(twaPath, 'utf8'));

const prevCode = Math.max(
  Number(versionData.versionCode) || 1,
  Number(twaData.appVersionCode) || 1
);

let nextCode = prevCode + 1;
const runNum = Number(process.env.GITHUB_RUN_NUMBER || 0);
if (runNum > 0 && runNum > prevCode) {
  nextCode = runNum;
}

const nextVersion = cleanTag || versionData.version;
const today = new Date().toISOString().slice(0, 10);

versionData.version = nextVersion;
versionData.versionCode = nextCode;
versionData.releaseDate = today;
if (process.env.APK_DOWNLOAD_URL) {
  versionData.apkUrl = process.env.APK_DOWNLOAD_URL;
}

twaData.appVersionName = nextVersion;
twaData.appVersion = nextVersion;
twaData.appVersionCode = nextCode;

if (process.env.APP_HOST) {
  const host = process.env.APP_HOST.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  twaData.host = host;
  twaData.iconUrl = `https://${host}/pwa-512x512.png`;
  twaData.maskableIconUrl = `https://${host}/pwa-maskable-512x512.png`;
  twaData.monochromeIconUrl = `https://${host}/pwa-maskable-512x512.png`;
  twaData.webManifestUrl = `https://${host}/manifest.webmanifest`;
  twaData.fullScopeUrl = `https://${host}/`;
}

if (process.env.KEY_ALIAS) {
  twaData.signingKey = {
    path: './android-release.keystore',
    alias: process.env.KEY_ALIAS,
  };
}

fs.writeFileSync(versionPath, JSON.stringify(versionData, null, 2) + '\n');
fs.writeFileSync(twaPath, JSON.stringify(twaData, null, 2) + '\n');

if (fs.existsSync(libVersionPath)) {
  let src = fs.readFileSync(libVersionPath, 'utf8');
  src = src.replace(
    /export const CURRENT_APP_VERSION = '[^']*';/,
    `export const CURRENT_APP_VERSION = '${nextVersion}';`
  );
  src = src.replace(
    /export const CURRENT_APP_VERSION_CODE = \d+;/,
    `export const CURRENT_APP_VERSION_CODE = ${nextCode};`
  );
  fs.writeFileSync(libVersionPath, src);
}

console.log(`Synced version=${nextVersion}, versionCode=${nextCode}`);
