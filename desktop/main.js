// 우리반 사진전시관 데스크톱 래퍼: 배포된 웹앱 주소를 창 안에서 엽니다.
const { app, BrowserWindow, shell } = require('electron');
const path = require('node:path');

const APP_URL = process.env.APP_URL || 'https://uri-ban-photo-gallery.onrender.com';

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 640,
    title: '우리반 사진전시관',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    backgroundColor: '#fbf7ef',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // 페이지가 다 열린 뒤 창과 웹 화면에 입력 포커스를 확실히 줍니다.
  win.webContents.on('did-finish-load', () => {
    win.focus();
    win.webContents.focus();
  });
  win.on('focus', () => win.webContents.focus());

  win.loadURL(APP_URL);

  // 바깥 주소 링크는 기본 브라우저에서 열고, 앱 창 안에서는 열지 않습니다.
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => app.quit());
