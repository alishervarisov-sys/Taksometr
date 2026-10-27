import React, { createContext, useContext, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography } from '@mui/material';
import { Keyboard as KeyboardIcon } from '@mui/icons-material';
import {
  bindingError, bindingFromEvent, bindingsError, defaultBindings, formatShortcut,
  readBindings, ShortcutBindings, shortcutsStorageKey, shortcutDefinitions,
} from '../utils/adminShortcuts';

const ShortcutsContext = createContext({ bindings: defaultBindings, save: (_bindings: ShortcutBindings) => {} });
export const useShortcutBindings = () => useContext(ShortcutsContext).bindings;

export const AdminShortcutsProvider: React.FC<{ adminId: string; children: React.ReactNode }> = ({ adminId, children }) => {
  const [bindings, setBindings] = useState(() => readBindings(adminId));
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === shortcutsStorageKey(adminId) || event.key === null) setBindings(readBindings(adminId));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [adminId]);
  useEffect(() => {
    const postBindings = (values: string[]) => {
      const desktop = (window as any).chrome?.webview;
      desktop?.postMessage({ type: 'ZAKI_SHORTCUTS', bindings: values });
    };
    postBindings(Object.values(bindings).filter(Boolean));
    return () => postBindings([]);
  }, [bindings]);
  const save = (next: ShortcutBindings) => {
    const error = bindingsError(next);
    if (error) throw new Error(error);
    localStorage.setItem(shortcutsStorageKey(adminId), JSON.stringify({ version: 1, bindings: next }));
    setBindings({ ...next });
  };
  return <ShortcutsContext.Provider value={{ bindings, save }}>{children}</ShortcutsContext.Provider>;
};

// A navigation request is consumed once, including when a cached page is revisited.
export function useOrderCreationShortcut(path: string, setOpen: (open: boolean) => void) {
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    if (location.pathname !== path || location.state?.adminShortcut !== 'create-order') return;
    setOpen(true);
    const { adminShortcut, ...state } = location.state;
    navigate({ pathname: location.pathname, search: location.search, hash: location.hash }, { replace: true, state });
  }, [location, navigate, path, setOpen]);
}

const AdminShortcuts: React.FC = () => {
  const navigate = useNavigate();
  const { bindings, save } = useContext(ShortcutsContext);
  const [helpOpen, setHelpOpen] = useState(false);
  const [draft, setDraft] = useState<ShortcutBindings>(bindings);
  const [error, setError] = useState('');
  const openSettings = () => { setDraft({ ...bindings }); setError(''); setHelpOpen(true); };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (helpOpen || event.defaultPrevented || event.repeat || event.isComposing) return;
      // Never navigate away from a draft, menu, or dialog, or intercept typing.
      const target = document.activeElement;
      if (target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"]')) return;
      const overlays = document.querySelectorAll<HTMLElement>('.MuiModal-root, [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]');
      if (Array.from(overlays).some(element => element.getClientRects().length > 0)) return;
      const binding = bindingFromEvent(event);
      if (!binding) return;
      const shortcut = shortcutDefinitions.find(item => bindings[item.id] === binding);
      if (!shortcut) return;
      event.preventDefault();
      if (shortcut.id === 'help') openSettings();
      else navigate(shortcut.path, 'create' in shortcut ? { state: { adminShortcut: 'create-order' } } : undefined);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [navigate, bindings, helpOpen]);

  const saveSettings = () => {
    const validation = bindingsError(draft);
    if (validation) { setError(validation); return; }
    try { save(draft); setHelpOpen(false); }
    catch { setError('Не удалось сохранить настройки. Разрешите хранение данных сайта и повторите.'); }
  };
  const helpBinding = bindings.help ? ` (${formatShortcut(bindings.help)})` : '';

  return <>
    <Button startIcon={<KeyboardIcon />} title={`Горячие клавиши${helpBinding}`} aria-label={`Горячие клавиши${helpBinding}`} onClick={openSettings} sx={{ mr: 1, minWidth: 40 }}>
      <Box component="span" sx={{ display: { xs: 'none', md: 'inline' } }}>Клавиши</Box>
    </Button>
    <Dialog open={helpOpen} onClose={() => setHelpOpen(false)} maxWidth="sm" fullWidth aria-labelledby="admin-shortcuts-title">
      <DialogTitle id="admin-shortcuts-title">Настройка горячих клавиш</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>Выберите поле и нажмите нужное сочетание: F1–F12 или букву/цифру с Ctrl либо Alt. Буквы работают по расположению клавиш, в том числе в русской раскладке.</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>Настройки сохраняются для текущего аккаунта в этом браузере или приложении Windows на этом устройстве. Во время ввода текста и в открытых окнах сочетания не срабатывают.</Typography>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {shortcutDefinitions.map(item => <Box key={item.id} sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 1 }}>
          <TextField fullWidth size="small" label={item.label} value={formatShortcut(draft[item.id])} InputProps={{ readOnly: true }}
            inputProps={{ 'aria-label': item.label }}
            onKeyDown={event => {
              if (event.key === 'Tab' || event.key === 'Escape') return;
              event.preventDefault(); event.stopPropagation();
              if (event.repeat || event.nativeEvent.isComposing || ['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return;
              const binding = bindingFromEvent(event.nativeEvent);
              const invalid = binding ? bindingError(binding) : 'Используйте F1–F12 или букву/цифру с Ctrl либо Alt.';
              if (invalid || !binding) { setError(invalid || 'Некорректное сочетание.'); return; }
              const duplicate = shortcutDefinitions.find(other => other.id !== item.id && draft[other.id] === binding);
              if (duplicate) { setError(`${formatShortcut(binding)} уже назначено: «${duplicate.label}».`); return; }
              setDraft(previous => ({ ...previous, [item.id]: binding })); setError('');
            }} />
          <Button aria-label={`Отключить: ${item.label}`} disabled={!draft[item.id]} onClick={() => { setDraft(previous => ({ ...previous, [item.id]: '' })); setError(''); }}>Отключить</Button>
        </Box>)}
        <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>Некоторые сочетания перехватывает браузер или Windows. На ноутбуках для F-клавиш может понадобиться Fn. Заказ отправляется кнопкой в форме.</Typography>
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        <Button onClick={() => { setDraft({ ...defaultBindings }); setError(''); }}>По умолчанию</Button>
        <Box sx={{ flexGrow: 1 }} />
        <Button onClick={() => setHelpOpen(false)}>Отмена</Button>
        <Button variant="contained" onClick={saveSettings}>Сохранить</Button>
      </DialogActions>
    </Dialog>
  </>;
};

export default AdminShortcuts;
