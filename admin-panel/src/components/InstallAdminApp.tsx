import { useEffect, useState } from 'react';
import { Button, Dialog, DialogTitle, DialogContent, DialogActions, Typography } from '@mui/material';
import InstallMobileIcon from '@mui/icons-material/InstallMobile';

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

// Keep the browser's offer while the administrator is still on the login page.
let pendingPrompt: InstallPrompt | null = null;
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  pendingPrompt = event as InstallPrompt;
});
window.addEventListener('appinstalled', () => { pendingPrompt = null; });

export default function InstallAdminApp() {
  const [prompt, setPrompt] = useState<InstallPrompt | null>(pendingPrompt);
  const [helpOpen, setHelpOpen] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [installing, setInstalling] = useState(false);
  const embedded = /; wv\)|\bWebView\b/i.test(navigator.userAgent)
    || !!(window as Window & { chrome?: { webview?: unknown } }).chrome?.webview;

  useEffect(() => {
    const display = window.matchMedia('(display-mode: standalone)');
    const update = () => setInstalled(display.matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);
    const capture = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallPrompt);
    };
    const complete = () => { setInstalled(true); setPrompt(null); setHelpOpen(false); };
    update();
    display.addEventListener('change', update);
    window.addEventListener('beforeinstallprompt', capture);
    window.addEventListener('appinstalled', complete);
    return () => {
      display.removeEventListener('change', update);
      window.removeEventListener('beforeinstallprompt', capture);
      window.removeEventListener('appinstalled', complete);
    };
  }, []);

  if (installed || embedded) return null;
  const install = async () => {
    if (!prompt) { setHelpOpen(true); return; }
    setInstalling(true);
    pendingPrompt = null;
    setPrompt(null);
    try {
      await prompt.prompt();
      await prompt.userChoice;
    } catch {
      setHelpOpen(true);
    } finally {
      setPrompt(null);
      setInstalling(false);
    }
  };

  return <>
    <Button startIcon={<InstallMobileIcon />} onClick={install} disabled={installing}
      sx={{ mx: 2, my: 1, minHeight: 44 }}>Установить приложение</Button>
    <Dialog open={helpOpen} onClose={() => setHelpOpen(false)} fullWidth maxWidth="xs">
      <DialogTitle>Установить ZaKi Admin</DialogTitle>
      <DialogContent>
        <Typography paragraph>Android и компьютер — откройте меню браузера и выберите «Установить приложение» или «Добавить на главный экран».</Typography>
        <Typography>iPhone и iPad — откройте сайт в Safari, нажмите «Поделиться», затем «На экран Домой».</Typography>
      </DialogContent>
      <DialogActions><Button onClick={() => setHelpOpen(false)}>Понятно</Button></DialogActions>
    </Dialog>
  </>;
}
