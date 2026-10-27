import React, { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Paper, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { GoogleAuthProvider, onAuthStateChanged, signInWithEmailAndPassword, signInWithPopup, signOut } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions } from '../firebase';

type Cell = { startMinute: number; endMinute: number } | null;
type Row = { courierId: string; name: string; city: string; days: Cell[] };
type Week = { weekStart: string; revision: number; rows: Row[]; updatedAt?: number };
type Loaded = Week & { couriers: Omit<Row, 'days'>[]; copiedFromWeek?: string | null };
const dayNames = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
export const addDays = (day: string, count: number) => new Date(Date.parse(`${day}T00:00:00Z`) + count * 86400000).toISOString().slice(0, 10);
export function monday(day = new Date(Date.now() + 5 * 3600000).toISOString().slice(0, 10)) {
  return addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
}
const time = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
const minute = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3)) : NaN;
const label = (cell: Cell) => cell ? `${time(cell.startMinute)}–${time(cell.endMinute)}${cell.endMinute < cell.startMinute ? ' (+1)' : ''}` : 'Выходной';
const call = async <T,>(name: string, data: unknown) => (await httpsCallable<unknown, T>(functions, name)(data)).data;
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Не удалось выполнить запрос';

export default function CourierSchedule() {
  const [uid, setUid] = useState<string | null>(null);
  const [weekStart, setWeekStart] = useState(monday);
  const [rows, setRows] = useState<Row[]>([]);
  const [revision, setRevision] = useState(0);
  const [available, setAvailable] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [days, setDays] = useState([true, true, true, true, true, false, false]);
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('20:00');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [copiedFromWeek, setCopiedFromWeek] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [reload, setReload] = useState(0);
  const [edit, setEdit] = useState<{ courierId: string; day: number; off: boolean; start: string; end: string } | null>(null);
  const generation = useRef(0);
  const revisionRef = useRef(0);
  const dirtyRef = useRef(false);
  const savingRef = useRef(false);
  const markDirty = () => { dirtyRef.current = true; setDirty(true); setNotice(''); };

  useEffect(() => onAuthStateChanged(auth, user => {
    generation.current++; setUid(user?.uid || null); setReload(value => value + 1); setRows([]); setReady(false); setBusy(false); setError('');
    setSelected(new Set()); setEdit(null); setCopiedFromWeek(null); dirtyRef.current = false; setDirty(false);
  }), []);

  useEffect(() => {
    const request = ++generation.current;
    setReady(false); setRows([]); setSelected(new Set()); setEdit(null); setCopiedFromWeek(null); setError('');
    dirtyRef.current = false; setDirty(false);
    if (!uid) return;
    let stop = () => {};
    setBusy(true);
    call<Loaded>('getAdminCourierSchedule', { weekStart }).then(result => {
      if (request !== generation.current) return;
      const saved = new Map(result.rows.map(row => [row.courierId, row]));
      const merged = result.couriers.map(courier => ({ ...courier, days: saved.get(courier.courierId)?.days || Array(7).fill(null) }));
      const active = new Set(result.couriers.map(row => row.courierId));
      setRows([...merged, ...result.rows.filter(row => !active.has(row.courierId))]);
      setAvailable(active); setRevision(result.revision); revisionRef.current = result.revision; setReady(true);
      setCopiedFromWeek(result.copiedFromWeek || null);
      setDirty(!!result.copiedFromWeek);
      stop = onSnapshot(doc(db, 'courierSchedules', weekStart), snapshot => {
        if (request !== generation.current || snapshot.metadata.fromCache || savingRef.current) return;
        const remoteRevision = snapshot.data()?.revision || 0;
        if (remoteRevision !== revisionRef.current) {
          if (dirtyRef.current) setError('График изменил другой администратор. Ваш черновик сохранён на экране; обновите неделю перед сохранением.');
          else setReload(value => value + 1);
        }
      }, failure => { if (request === generation.current) { setReady(false); setRows([]); setEdit(null); setError(errorText(failure)); } });
    }).catch(failure => { if (request === generation.current) setError(errorText(failure)); })
      .finally(() => { if (request === generation.current) setBusy(false); });
    return () => { generation.current++; stop(); };
  }, [uid, weekStart, reload]);

  function moveWeek(day: string) {
    if (dirtyRef.current && !window.confirm('Несохранённые изменения будут потеряны. Перейти к другой неделе?')) return;
    setEdit(null); setNotice(''); setWeekStart(monday(day));
  }
  function cell(startTime: string, endTime: string): Cell | undefined {
    const startMinute = minute(startTime), endMinute = minute(endTime);
    if (!Number.isFinite(startMinute) || !Number.isFinite(endMinute) || startMinute === endMinute) {
      setError('Укажите разное время начала и окончания смены'); return undefined;
    }
    setError(''); return { startMinute, endMinute };
  }
  function apply(off: boolean) {
    const value = off ? null : cell(start, end);
    if (value === undefined) return;
    setRows(previous => previous.map(row => selected.has(row.courierId) && available.has(row.courierId)
      ? { ...row, days: row.days.map((old, index) => days[index] ? value : old) } : row));
    markDirty();
  }
  async function save() {
    const request = generation.current;
    savingRef.current = true; setBusy(true); setError(''); setNotice('');
    try {
      const result = await call<Week>('saveAdminCourierSchedule', { weekStart, revision, rows: rows.map(({ courierId, days }) => ({ courierId, days })) });
      if (request !== generation.current) return;
      setRows(result.rows); setRevision(result.revision); revisionRef.current = result.revision;
      dirtyRef.current = false; setDirty(false); setNotice('График опубликован и доступен курьерам');
      // Re-read the authoritative revision in case another save followed ours.
      setReload(value => value + 1);
    } catch (failure) { if (request === generation.current) setError(errorText(failure)); }
    finally { savingRef.current = false; if (request === generation.current) setBusy(false); }
  }
  async function login(google: boolean) {
    setBusy(true); setError('');
    try {
      if (google) { const provider = new GoogleAuthProvider(); provider.setCustomParameters({ prompt: 'select_account' }); await signInWithPopup(auth, provider); }
      else await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (failure) { setError(errorText(failure)); }
    finally { setPassword(''); setBusy(false); }
  }

  return <Box>
    <Typography variant="h4" fontWeight={700} gutterBottom>График смен</Typography>
    <Typography color="text.secondary" sx={{ mb: 2 }}>Общий график курьеров · время Душанбе · ночная смена отмечена (+1 день)</Typography>
    {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
    {notice && <Alert severity="success" sx={{ mb: 2 }}>{notice}</Alert>}
    {ready && copiedFromWeek && <Alert severity="info" sx={{ mb: 2 }}>
      График перенесён с недели {copiedFromWeek.split('-').reverse().join('.')}. Проверьте смены, внесите изменения при необходимости и нажмите «Опубликовать график».
    </Alert>}
    {!ready && !busy && <Paper sx={{ p: 3, mb: 2 }}>
      <Typography sx={{ mb: 2 }}>Войдите в подтверждённую учётную запись администратора. Подходит существующая учётная запись проверяющего с доступом ко всем городам.</Typography>
      {uid && <Button onClick={() => void signOut(auth)}>Сменить учётную запись</Button>}
      <Button onClick={() => void login(true)}>Войти через Google</Button>
      <Box component="form" onSubmit={event => { event.preventDefault(); void login(false); }} sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, mt: 2 }}>
        <TextField label="Email администратора" type="email" value={email} onChange={event => setEmail(event.target.value)} autoComplete="username" required size="small" />
        <TextField label="Пароль" type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="current-password" required size="small" />
        <Button type="submit" variant="contained">Войти</Button>
      </Box>
    </Paper>}
    <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1, mb: 2 }}>
      <Button disabled={busy} onClick={() => moveWeek(addDays(weekStart, -7))}>← Неделя</Button>
      <TextField label="Неделя с понедельника" type="date" value={weekStart} onChange={event => { if (event.target.value) moveWeek(event.target.value); }} InputLabelProps={{ shrink: true }} size="small" disabled={busy} />
      <Button disabled={busy} onClick={() => moveWeek(addDays(weekStart, 7))}>Неделя →</Button>
      <Button disabled={busy} onClick={() => moveWeek(monday())}>Текущая</Button>
      <Button disabled={busy} onClick={() => moveWeek(addDays(monday(), 7))}>Следующая</Button>
      <Button disabled={busy || !uid} onClick={() => { if (!dirtyRef.current || window.confirm('Загрузить опубликованный график и сбросить черновик?')) setReload(value => value + 1); }}>Обновить</Button>
      {ready && <Chip label={revision ? `Опубликован · версия ${revision}` : copiedFromWeek ? 'Перенесён · черновик' : 'Ещё не опубликован'} size="small" />}
    </Box>
    {busy && <CircularProgress size={24} />}
    {ready && <>
      <Paper sx={{ p: 2, mb: 2 }}>
        <Typography fontWeight={600}>Назначить выбранным курьерам ({selected.size})</Typography>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, my: 1 }}>
          {dayNames.map((name, index) => <FormControlLabel key={name} label={name} control={<Checkbox checked={days[index]} disabled={busy} onChange={event => setDays(values => values.map((value, i) => i === index ? event.target.checked : value))} />} />)}
        </Box>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 2 }}>
          <TextField label="Начало" type="time" value={start} onChange={event => setStart(event.target.value)} InputLabelProps={{ shrink: true }} size="small" disabled={busy} />
          <TextField label="Окончание" type="time" value={end} onChange={event => setEnd(event.target.value)} InputLabelProps={{ shrink: true }} size="small" disabled={busy} />
          <Button onClick={() => apply(false)} disabled={busy || !selected.size || !days.some(Boolean)}>Назначить часы</Button>
          <Button onClick={() => apply(true)} disabled={busy || !selected.size || !days.some(Boolean)}>Выходной</Button>
        </Box>
      </Paper>
      <TableContainer component={Paper} sx={{ maxHeight: '65vh' }}>
        <Table stickyHeader size="small" aria-label="Общий недельный график курьеров">
          <TableHead><TableRow>
            <TableCell padding="checkbox"><Checkbox inputProps={{ 'aria-label': 'Выбрать всех курьеров' }} disabled={busy || !available.size} checked={available.size > 0 && selected.size === available.size} indeterminate={selected.size > 0 && selected.size < available.size} onChange={event => setSelected(event.target.checked ? new Set(available) : new Set())} /></TableCell>
            <TableCell sx={{ minWidth: 180 }}>Курьер</TableCell>
            {dayNames.map((name, i) => <TableCell key={name} align="center" sx={{ minWidth: 120 }}>{name}<br />{addDays(weekStart, i).slice(5).split('-').reverse().join('.')}</TableCell>)}
          </TableRow></TableHead>
          <TableBody>{rows.map(row => <TableRow key={row.courierId}>
            <TableCell padding="checkbox"><Checkbox inputProps={{ 'aria-label': `Выбрать ${row.name}` }} checked={selected.has(row.courierId)} disabled={busy || !available.has(row.courierId)} onChange={event => setSelected(previous => { const next = new Set(previous); event.target.checked ? next.add(row.courierId) : next.delete(row.courierId); return next; })} /></TableCell>
            <TableCell><Typography fontWeight={600}>{row.name}</Typography><Typography variant="caption" color="text.secondary">{row.city}</Typography>
              {!available.has(row.courierId) && <Box><Typography variant="caption" color="error">Курьер недоступен</Typography><Button size="small" disabled={busy} onClick={() => { setRows(previous => previous.filter(item => item.courierId !== row.courierId)); markDirty(); }}>Удалить из графика</Button></Box>}
            </TableCell>
            {row.days.map((value, i) => <TableCell key={i} align="center"><Button size="small" disabled={busy || !available.has(row.courierId)} color={value ? 'primary' : 'inherit'} aria-label={`${row.name}, ${dayNames[i]}: ${label(value)}`} onClick={() => setEdit({ courierId: row.courierId, day: i, off: !value, start: time(value?.startMinute ?? 540), end: time(value?.endMinute ?? 1200) })}>{label(value)}</Button></TableCell>)}
          </TableRow>)}</TableBody>
        </Table>
      </TableContainer>
      {!rows.length && <Alert severity="info">В системе пока нет доступных курьеров.</Alert>}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mt: 2 }}>
        <Button variant="contained" onClick={() => void save()} disabled={busy || !dirty}>Опубликовать график</Button>
        <Typography color="text.secondary">{dirty ? 'Есть несохранённые изменения' : 'Изменения появятся у курьеров после публикации'}</Typography>
      </Box>
    </>}
    <Dialog open={!!edit} onClose={() => setEdit(null)}>
      <DialogTitle>{rows.find(row => row.courierId === edit?.courierId)?.name} · {dayNames[edit?.day || 0]}</DialogTitle>
      {edit && <DialogContent>
        <FormControlLabel label="Выходной" control={<Checkbox checked={edit.off} onChange={event => setEdit({ ...edit, off: event.target.checked })} />} />
        <Box sx={{ display: 'flex', gap: 2, mt: 2 }}>
          <TextField label="Начало" type="time" value={edit.start} disabled={edit.off} onChange={event => setEdit({ ...edit, start: event.target.value })} InputLabelProps={{ shrink: true }} />
          <TextField label="Окончание" type="time" value={edit.end} disabled={edit.off} onChange={event => setEdit({ ...edit, end: event.target.value })} InputLabelProps={{ shrink: true }} />
        </Box>
      </DialogContent>}
      <DialogActions><Button onClick={() => setEdit(null)}>Отмена</Button><Button onClick={() => {
        if (!edit) return; const value = edit.off ? null : cell(edit.start, edit.end); if (value === undefined) return;
        setRows(previous => previous.map(row => row.courierId === edit.courierId ? { ...row, days: row.days.map((old, i) => i === edit.day ? value : old) } : row)); markDirty(); setEdit(null);
      }}>Применить</Button></DialogActions>
    </Dialog>
  </Box>;
}
