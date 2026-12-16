// Firma ad-hoc de la app de macOS después de empaquetarla (sin cuenta de Apple Developer).
// Sin firma válida, macOS muestra "TnextLoom está dañado y no se puede abrir".
// Con esta firma, el aviso es el normal de "desarrollador no identificado" y se abre con clic derecho → Abrir.
const path = require('path');
const { execFileSync } = require('child_process');

module.exports = async function adhocSign(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const appName = `${context.packager.appInfo.productFilename}.app`;
  const appPath = path.join(context.appOutDir, appName);
  const entitlements = path.join(__dirname, 'entitlements.mac.plist');
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', '--entitlements', entitlements, appPath], { stdio: 'inherit' });
  execFileSync('codesign', ['--verify', '--deep', '--strict', appPath], { stdio: 'inherit' });
  console.log(`Firma ad-hoc aplicada a ${appName}`);
};
