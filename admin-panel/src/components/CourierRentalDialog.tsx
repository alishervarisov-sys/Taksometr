import React, { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, Switch, TextField, Typography } from '@mui/material';
import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup } from 'firebase/auth';
import { httpsCallable } from 'firebase/functions';
import { auth, functions } from '../firebase';

interface RentalSettings {
  enabled: boolean;
  dailyAmount: number;
  debitTime: string;
  revision: number;
  nextDebitAt: number;
  lastDebitAt: number;
}
interface Props {
  courier: { id: string; name: string; surname?: string };
  onClose: () => void;
  onSaved: () => void;
}
const call = async <T,>(name: string, data: unknown) => (await httpsCallable<unknown, T>(functions, name)(data)).data;
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Не удалось сохранить аренду';

export default function CourierRentalDialog({ courier, onClose, onSaved }: Props) {
  const [settings, setSettings] = useState<RentalSettings | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [amount, setAmount] = useState('');
  const [time, setTime] = useState('20:00');
  const [account, setAccount] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const generation = useRef(0);

  useEffect(() => {
    const stop = onAuthStateChanged(auth, user => {
      const request = ++generation.current;
      setSettings(null); setError(''); setLoading(!!user);
      setAccount(user?.email || user?.uid || '');
      if (!user) return;
      call<RentalSettings>('getCourierRental', { courierId: courier.id }).then(result => {
        if (request !== generation.current) return;
        setSettings(result); setEnabled(result.enabled);
        setAmount(result.dailyAmount ? String(result.dailyAmount) : ''); setTime(result.debitTime);
      }).catch(failure => { if (request === generation.current) setError(errorText(failure)); })
        .finally(() => { if (request === generation.current) setLoading(false); });
    });
    return () => { generation.current++; stop(); };
  }, [courier.id, reload]);

  const signIn = async () => {
    setError('');
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(auth, provider);
    } catch (failure) { setError(errorText(failure)); }
  };
  const save = async () => {
    if (!settings) return;
    const value = Number(amount.replace(',', '.'));
    if (enabled && (!Number.isFinite(value) || value <= 0 || value > 100000 ||
      Math.abs(value * 100 - Math.round(value * 100)) > 0.000001)) {
      setError('Укажите сумму от 0.01 до 100000 сомони, не более двух знаков после запятой'); return;
    }
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) { setError('Укажите время списания'); return; }
    const request = generation.current;
    setSaving(true); setError('');
    try {
      await call<RentalSettings>('saveCourierRental', { courierId: courier.id, enabled,
        dailyAmount: enabled ? value : 0, debitTime: time, revision: settings.revision });
      if (request !== generation.current) return;
      onSaved(); onClose();
    } catch (failure) { if (request === generation.current) setError(errorText(failure)); }
    finally { setSaving(false); }
  };
  return <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="sm">
    <DialogTitle>Аренда скутера — {courier.name} {courier.surname || ''}</DialogTitle>
    <DialogContent>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Для управления списаниями нужен подтверждённый аккаунт администратора, как в проверке заявок курьеров.
      </Typography>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
        {account && <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{account}</Typography>}
        <Button onClick={signIn} disabled={saving}>{account ? 'Сменить аккаунт' : 'Войти через Google'}</Button>
      </Box>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {loading ? <CircularProgress size={24} /> : settings && <>
        <FormControlLabel label="Ежедневная аренда включена" control={
          <Switch checked={enabled} disabled={saving} onChange={event => setEnabled(event.target.checked)} />
        } />
        <TextField label="Аренда в день (сомони)" value={amount} fullWidth margin="normal"
          disabled={!enabled || saving} inputProps={{ inputMode: 'decimal' }}
          onChange={event => setAmount(event.target.value)} />
        <TextField label="Время списания по Душанбе" type="time" value={time} fullWidth margin="normal"
          disabled={!enabled || saving} InputLabelProps={{ shrink: true }} inputProps={{ step: 60 }}
          onChange={event => setTime(event.target.value)} />
        <Alert severity="info" sx={{ mt: 2 }}>
          Списание ежедневно, в том числе вне смены. При нехватке средств баланс уйдёт в минус.
          Курьер получит push и запись в истории уведомлений и операций.
          Первое списание — в ближайшее выбранное время после включения. Уже наступившие списания сохраняются при отключении.
        </Alert>
        {!!settings.nextDebitAt && <Typography variant="body2" sx={{ mt: 2 }}>
          По сохранённым условиям следующее списание: {new Date(settings.nextDebitAt).toLocaleString('ru-RU', { timeZone: 'Asia/Dushanbe' })} (Душанбе)
        </Typography>}
      </>}
    </DialogContent>
    <DialogActions>
      {account && <Button disabled={loading || saving} onClick={() => setReload(value => value + 1)}>Обновить</Button>}
      <Button onClick={onClose} disabled={saving}>Закрыть</Button>
      <Button variant="contained" onClick={save} disabled={!settings || loading || saving}>
        {saving ? 'Сохранение…' : 'Сохранить'}
      </Button>
    </DialogActions>
  </Dialog>;
}
