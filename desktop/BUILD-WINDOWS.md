# Building RotoStudio for Windows

## Requirements

- Windows 10 or newer, x64.
- Node.js LTS for Windows (x64), installed from https://nodejs.org. Node 20 or newer is recommended.
- An internet connection for the first `npm install` and for the first Electron download. The built app itself runs fully offline.

## Steps

1. Open PowerShell or Command Prompt on the Windows PC.
2. Change into the desktop folder:

   ```bat
   cd C:\path\to\Rotostudio\desktop
   ```

3. Install the build dependencies:

   ```bat
   npm install
   ```

4. Run the app from source to test it:

   ```bat
   npm start
   ```

   This first copies `..\app\src\main\assets` into `desktop\web`, then opens RotoStudio in an Electron window.

5. Build the Windows installer and portable executable:

   ```bat
   npm run dist
   ```

   This copies the assets again, then runs electron-builder for Windows x64 with both NSIS and portable targets.

## Output

The executables are written to `desktop\dist`:

- `RotoStudio Setup 1.0.0.exe` - NSIS installer.
- `RotoStudio 1.0.0.exe` - portable executable.
- `win-unpacked\RotoStudio.exe` - unpacked build used by the installer.

No launcher icon is configured because there is no PNG of at least 256x256 under `app\src\main\res`. The build uses Electron's default icon.
