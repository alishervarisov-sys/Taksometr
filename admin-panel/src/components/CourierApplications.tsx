import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, FormControlLabel, Grid, MenuItem, Paper, Table, TableBody, TableCell,
  TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { GoogleAuthProvider, onAuthStateChanged, signInWithEmailAndPassword, signInWithPopup, signOut } from 'firebase/auth';
import { httpsCallable } from 'firebase/functions';
import { auth, functions } from '../firebase';

type Status = 'PENDING' | 'REJECTED' | 'APPROVED';
interface Application {
  id: string; name: string; surname: string; birthYear: string; city: string; phone: string;
  status: Status; revision: number; submittedAt: number; reason?: string; photos?: Record<string, string>;
}
type Cursor = { submittedAt: number; id: string } | null;
const labels = { PENDING: 'На проверке', REJECTED: 'Отклонённые', APPROVED: 'Одобренные' };
const photoLabels: Record<string, string> = { passportFront: 'Паспорт — лицевая сторона', passportBack: 'Паспорт — обратная сторона', scooter: 'Фото скутера' };
const call = async <T,>(name: string, data = {}) => (await httpsCallable<unknown, T>(functions, name)(data)).data;
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Не удалось выполнить запрос. Повторите попытку';

interface Props {
  onChanged: () => void;
  couriers: Array<{ id: string; name: string; surname: string; phone: string }>;
}

/** Uses a real Firebase Auth reviewer session, independent of legacy localStorage adminId. */
export default function CourierApplications({ onChanged, couriers }: Props) {
  const [authorized, setAuthorized] = useState(false);
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState<Status>('PENDING');
  const [rows, setRows] = useState<Application[]>([]);
  const [next, setNext] = useState<Cursor>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Application | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [detailError, setDetailError] = useState('');
  const [photo, setPhoto] = useState<{ label: string; jpeg: string } | null>(null);
  const [bindCourier, setBindCourier] = useState('');
  const [bindNumber, setBindNumber] = useState('');
  const [resolveConflict, setResolveConflict] = useState(false);
  const [notice, setNotice] = useState('');
  const accessGeneration = useRef(0);

  useEffect(() => {
    let active = true;
    let generation = 0;
    const stop = onAuthStateChanged(auth, user => {
      const request = ++generation;
      accessGeneration.current++;
      setChecking(true);
      setAuthorized(false);
      setRows([]); setSelected(null); setPhoto(null); setNotice(''); setNext(null);
      if (!user) { setChecking(false); return; }
      call('verifyCourierReviewer').then(() => {
        if (active && request === generation) { setAuthorized(true); setError(''); }
      }).catch(() => {
        if (active && request === generation) setError('У этой учётной записи нет доступа к проверке заявок');
      }).finally(() => { if (active && request === generation) setChecking(false); });
    });
    return () => { active = false; accessGeneration.current++; stop(); };
  }, []);

  const load = useCallback(async (after: Cursor = null) => {
    if (!authorized) return;
    const generation = accessGeneration.current;
    setBusy(true); setError('');
    try {
      const result = await call<{ applications: Application[]; next: Cursor }>('getCourierApplications', { status, after });
      if (generation !== accessGeneration.current) return;
      setRows(previous => after ? [...previous, ...result.applications] : result.applications);
      setNext(result.next);
    } catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); }
  }, [authorized, status]);
  useEffect(() => { setRows([]); setNext(null); void load(); }, [load]);

  const login = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError('');
    try { await signInWithEmailAndPassword(auth, email.trim(), password); }
    catch { setError('Не удалось войти. Проверьте email и пароль доступа к заявкам'); }
    finally { setPassword(''); setBusy(false); }
  };
  const loginGoogle = async () => {
    setBusy(true); setError('');
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(auth, provider);
    } catch { setError('Не удалось войти через Google. Разрешите окно входа и повторите попытку в браузере.'); }
    finally { setBusy(false); }
  };
  const open = async (id: string) => {
    const generation = accessGeneration.current;
    setDetailBusy(true); setError(''); setDetailError(''); setReason('');
    try {
      const application = await call<Application>('getCourierApplicationDetails', { applicationId: id });
      if (generation === accessGeneration.current) setSelected(application);
    }
    catch (failure) { setError(errorText(failure)); }
    finally { setDetailBusy(false); }
  };
  const review = async (decision: 'APPROVED' | 'REJECTED') => {
    if (!selected) return;
    setDetailBusy(true); setDetailError('');
    try {
      await call('reviewCourierApplication', { applicationId: selected.id, revision: selected.revision, decision, reason });
      setSelected(null); setPhoto(null); setReason(''); onChanged(); await load();
    } catch (failure) { setDetailError(errorText(failure)); }
    finally { setDetailBusy(false); }
  };
  const bind = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      await call('bindCourierLoginPhone', { applicationId: bindCourier, phone: bindNumber, resolveConflict });
      setNotice('Номер привязан. Курьер сможет подтвердить его по SMS и открыть прежний аккаунт.');
      setResolveConflict(false); onChanged();
    } catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); }
  };

  return <Paper variant="outlined" sx={{ p: 2, mb: 3 }}>
    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2, mb: 2 }}>
      <Typography variant="h6">Заявки новых курьеров</Typography>
      {authorized && <Button onClick={() => void signOut(auth)} disabled={busy || detailBusy}>Закрыть доступ к документам</Button>}
    </Box>
    {checking ? <CircularProgress size={24} /> : !authorized ? <>
      <Typography color="text.secondary" sx={{ mb: 2 }}>Для проверки паспортов войдите в защищённую учётную запись проверяющего.</Typography>
      <Button variant="outlined" onClick={() => void loginGoogle()} disabled={busy} sx={{ mb: 2 }}>Войти через Google</Button>
      <Box component="form" onSubmit={login} sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'center' }}>
        <TextField type="email" label="Email проверяющего" value={email} onChange={event => setEmail(event.target.value)} required autoComplete="username" size="small" />
        <TextField type="password" label="Пароль" value={password} onChange={event => setPassword(event.target.value)} required autoComplete="current-password" size="small" />
        <Button type="submit" variant="contained" disabled={busy}>Открыть заявки</Button>
      </Box>
    </> : <>
      <Box sx={{ display: 'flex', gap: 2, mb: 2 }}>
        <TextField select label="Статус заявки" value={status} onChange={event => setStatus(event.target.value as Status)} size="small" disabled={busy} sx={{ minWidth: 190 }}>
          {Object.entries(labels).map(([value, label]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}
        </TextField>
        <Button onClick={() => void load()} disabled={busy || detailBusy}>Обновить</Button>
      </Box>
      {busy && <CircularProgress size={24} />}
      <Table size="small" aria-label="Заявки курьеров">
        <TableHead><TableRow><TableCell>Курьер</TableCell><TableCell>Телефон</TableCell><TableCell>Город / район</TableCell><TableCell>Отправлена</TableCell><TableCell /></TableRow></TableHead>
        <TableBody>{rows.map(row => <TableRow key={row.id}>
          <TableCell>{row.name} {row.surname}</TableCell><TableCell>{row.phone}</TableCell><TableCell>{row.city}</TableCell>
          <TableCell>{new Date(row.submittedAt).toLocaleString('ru-RU')}</TableCell>
          <TableCell><Button onClick={() => void open(row.id)} disabled={detailBusy}>Открыть анкету</Button></TableCell>
        </TableRow>)}</TableBody>
      </Table>
      {!rows.length && !busy && <Typography color="text.secondary" sx={{ my: 2 }}>Заявок с этим статусом пока нет.</Typography>}
      {next && <Button onClick={() => void load(next)} disabled={busy}>Показать ещё</Button>}
      <Box sx={{ mt: 3 }}>
        <Typography variant="subtitle1">Номер для входа существующего курьера</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Проверьте владельца номера перед привязкой. Баланс и история останутся в выбранном аккаунте.</Typography>
        <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
          <TextField select label="Курьер" value={bindCourier} size="small" sx={{ minWidth: 240 }} disabled={busy} onChange={event => {
            setBindCourier(event.target.value); setBindNumber(couriers.find(courier => courier.id === event.target.value)?.phone || ''); setResolveConflict(false);
          }}>{couriers.map(courier => <MenuItem key={courier.id} value={courier.id}>{courier.name} {courier.surname} · {courier.phone || 'без номера'}</MenuItem>)}</TextField>
          <TextField label="Телефон +992…" value={bindNumber} onChange={event => setBindNumber(event.target.value)} disabled={busy} size="small" />
          <Button onClick={() => void bind()} disabled={busy || !bindCourier || !bindNumber}>Привязать номер</Button>
        </Box>
        <FormControlLabel control={<Checkbox checked={resolveConflict} onChange={event => setResolveConflict(event.target.checked)} disabled={busy} />} label="Проверил владельца: разрешить конфликт старых дублирующихся номеров в пользу выбранного курьера" />
      </Box>
    </>}
    {notice && <Alert severity="success" sx={{ mt: 2 }}>{notice}</Alert>}
    {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
    <Dialog open={authorized && !!selected} onClose={() => { if (!detailBusy) { setSelected(null); setPhoto(null); } }} maxWidth="md" fullWidth>
      <DialogTitle>Анкета курьера</DialogTitle>
      <DialogContent dividers>{selected && <>
        <Typography variant="h6">{selected.name} {selected.surname}</Typography>
        <Typography>{selected.phone} · {selected.city} · {selected.birthYear} г. р.</Typography>
        <Typography sx={{ mb: 2 }}>Статус: {labels[selected.status]}</Typography>
        {selected.reason && <Alert severity="warning" sx={{ mb: 2 }}>Причина отказа: {selected.reason}</Alert>}
        <Grid container spacing={2}>{Object.entries(photoLabels).map(([kind, label]) => <Grid item xs={12} sm={4} key={kind}>
          <Typography variant="body2">{label}</Typography>
          {selected.photos?.[kind] ? <Button sx={{ width: '100%' }} aria-label={`Увеличить: ${label}`} onClick={() => setPhoto({ label, jpeg: selected.photos![kind] })}>
            <Box component="img" alt={label} src={`data:image/jpeg;base64,${selected.photos[kind]}`} sx={{ width: '100%', height: 180, objectFit: 'contain' }} />
          </Button> : <Alert severity="warning">Фото отсутствует</Alert>}
        </Grid>)}</Grid>
        {selected.status === 'PENDING' && <TextField label="Причина отказа" multiline minRows={2} fullWidth value={reason} onChange={event => setReason(event.target.value)} inputProps={{ maxLength: 1000 }} disabled={detailBusy} helperText="Обязательна при отказе. Курьер увидит причину и сможет исправить заявку." sx={{ mt: 2 }} />}
        {detailError && <Alert severity="error" sx={{ mt: 2 }}>{detailError}</Alert>}
      </>}</DialogContent>
      <DialogActions>
        <Button onClick={() => setSelected(null)} disabled={detailBusy}>Закрыть</Button>
        {selected?.status === 'PENDING' && <>
          <Button color="error" onClick={() => void review('REJECTED')} disabled={detailBusy || !reason.trim()}>Отклонить с причиной</Button>
          <Button variant="contained" onClick={() => void review('APPROVED')} disabled={detailBusy}>Одобрить</Button>
        </>}
      </DialogActions>
    </Dialog>
    <Dialog open={authorized && !!photo && !!selected} onClose={() => setPhoto(null)} maxWidth="lg" fullWidth>
      <DialogTitle>{photo?.label}</DialogTitle><DialogContent>{photo && <Box component="img" src={`data:image/jpeg;base64,${photo.jpeg}`} alt={photo.label} sx={{ width: '100%', maxHeight: '75vh', objectFit: 'contain' }} />}</DialogContent>
      <DialogActions><Button onClick={() => setPhoto(null)}>Закрыть фото</Button></DialogActions>
    </Dialog>
  </Paper>;
}
