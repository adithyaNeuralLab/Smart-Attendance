const fs = require('fs');
const path = require('path');
const { execFileSync, execSync } = require('child_process');

const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'installer', 'Smart-Attendance-Installer');
const stageDir = path.join(rootDir, 'installer', 'build', 'stage');
const tempOut = path.join(rootDir, 'installer', 'build');

const cscExe = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';

function copyRecursive(src, dest, excludeNames = new Set()) {
  if (!fs.existsSync(src)) return;
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    const base = path.basename(src);
    if (excludeNames.has(base)) return;
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dest, entry), excludeNames);
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

console.log('[1/5] Preparing clean installer build directories...');
fs.rmSync(tempOut, { recursive: true, force: true });
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(stageDir, { recursive: true });
fs.mkdirSync(outDir, { recursive: true });

console.log('[2/5] Compiling native Windows launcher SmartAttendance.exe...');
if (!fs.existsSync(cscExe)) {
  throw new Error(`C# compiler not found at ${cscExe}`);
}
const launcherCs = path.join(rootDir, 'installer', 'src', 'SmartAttendanceLauncher.cs');
const launcherExeInOut = path.join(outDir, 'SmartAttendance.exe');
const launcherExeInStage = path.join(stageDir, 'SmartAttendance.exe');
execFileSync(cscExe, ['/nologo', '/optimize+', `/out:${launcherExeInStage}`, launcherCs], {
  stdio: 'inherit'
});
fs.copyFileSync(launcherExeInStage, launcherExeInOut);

console.log('[3/5] Staging server, client, portable Node.js runtime, and dependencies...');
copyRecursive(path.join(rootDir, 'server'), path.join(stageDir, 'server'));
copyRecursive(path.join(rootDir, 'client'), path.join(stageDir, 'client'));
fs.copyFileSync(path.join(rootDir, 'package.json'), path.join(stageDir, 'package.json'));
fs.copyFileSync(path.join(rootDir, '.env.example'), path.join(stageDir, '.env.example'));
if (fs.existsSync(path.join(rootDir, 'LICENSE'))) {
  fs.copyFileSync(path.join(rootDir, 'LICENSE'), path.join(stageDir, 'LICENSE'));
  fs.copyFileSync(path.join(rootDir, 'LICENSE'), path.join(outDir, 'LICENSE'));
}

const runtimeDir = path.join(stageDir, 'runtime');
fs.mkdirSync(runtimeDir, { recursive: true });
fs.copyFileSync(process.execPath, path.join(runtimeDir, 'node.exe'));

copyRecursive(
  path.join(rootDir, 'node_modules'),
  path.join(stageDir, 'node_modules'),
  new Set(['.cache'])
);

console.log('[4/5] Compressing application payload archive...');
const payloadZip = path.join(tempOut, 'app-payload.zip');
execFileSync('tar.exe', ['-a', '-c', '-f', payloadZip, '-C', stageDir, '.'], {
  stdio: 'inherit'
});

console.log('[5/5] Compiling self-extracting Smart-Attendance-Setup.exe...');
const setupCs = path.join(rootDir, 'installer', 'src', 'SmartAttendanceSetup.cs');
const installPs1 = path.join(rootDir, 'installer', 'src', 'install.ps1');
const setupExe = path.join(outDir, 'Smart-Attendance-Setup.exe');

execFileSync(
  cscExe,
  [
    '/nologo',
    '/optimize+',
    `/resource:${payloadZip},app-payload.zip`,
    `/resource:${installPs1},install.ps1`,
    `/out:${setupExe}`,
    setupCs
  ],
  { stdio: 'inherit' }
);

fs.writeFileSync(
  path.join(outDir, 'INSTALL-GUIDE.txt'),
  `Smart Academic Attendance & Student Monitoring Ecosystem v3.0.0
==================================================================

1. Run Smart-Attendance-Setup.exe (or Smart-Attendance-Setup.exe /Q for silent install)
   to install the application into:
   %LOCALAPPDATA%\\SmartAttendance

2. The installer automatically:
   - Extracts the bundled Node.js runtime, modular server, and PWA web client
   - Generates a cryptographically random JWT_SECRET in .env
   - Creates Desktop and Start Menu shortcuts
   - Launches SmartAttendance.exe and opens http://localhost:5050

3. Database Options:
   - Local MongoDB (mongodb://127.0.0.1:27017/smart_attendance)
   - MongoDB Atlas Cloud (update MONGODB_URI in %LOCALAPPDATA%\\SmartAttendance\\.env)
   - Embedded MongoDB fallback (automatic if primary MongoDB is unavailable)

4. Demo Accounts (auto-seeded on fresh database):
   - Admin:   admin@college.edu / admin123
   - HoD:     hod.cse@college.edu / hod123
   - Teacher: prof.sharma@college.edu / teacher123
   - Student: 1MS21CS001 / student123
   - Parent:  parent.aarav@college.edu / parent123
`,
  'utf8'
);

const setupSizeMb = (fs.statSync(setupExe).size / (1024 * 1024)).toFixed(2);
const launcherSizeKb = (fs.statSync(launcherExeInOut).size / 1024).toFixed(1);
fs.rmSync(tempOut, { recursive: true, force: true });
console.log('----------------------------------------------------');
console.log('Standalone Windows Installer built successfully!');
console.log(`Folder: ${outDir}`);
console.log(` - Smart-Attendance-Setup.exe (${setupSizeMb} MB)`);
console.log(` - SmartAttendance.exe (${launcherSizeKb} KB)`);
console.log(` - INSTALL-GUIDE.txt`);
console.log('----------------------------------------------------');
