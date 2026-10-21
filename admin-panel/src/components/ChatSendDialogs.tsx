import React, {useEffect, useRef, useState} from 'react';
import {Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, MenuItem, Stack, TextField, Typography} from '@mui/material';
import {httpsCallable} from 'firebase/functions';
import {auth, functions} from '../firebase';
import {compressChatPhoto, compressChatVideo, PreparedChatMedia} from '../utils/chatMedia';
import {pastedChatMedia} from '../utils/chatClipboard';

type Send = (payload: object) => Promise<boolean>;
export type SharedPoint = {latitude: number; longitude: number; address: string; timestamp?: number};
export type DeliveryShare = {deliveryId: string; status: string; courierName: string; amount: number | null; snapshotAt: number;
  pickup?: SharedPoint; destination?: SharedPoint; point?: SharedPoint; source?: string};
const statusName = (value: string) => ({PENDING: 'Ожидает курьера', IN_PROGRESS: 'В доставке', COMPLETED: 'Завершён', CANCELLED: 'Отменён'}[value] || value);
const mapUrl = (point: SharedPoint) => `https://www.google.com/maps/search/?api=1&query=${point.latitude},${point.longitude}`;
export function DeliveryShareCard({share}: {share: DeliveryShare}) {
  return <Box><Typography fontWeight={700}>Заказ №{share.deliveryId}</Typography><Typography variant="body2">{statusName(share.status)}{share.amount !== null ? ` · ${share.amount} сомони` : ''}</Typography>
    <Typography variant="body2">{share.pickup?.address || 'Адрес забора не указан'} → {share.destination?.address || 'Адрес доставки не указан'}</Typography>
    {share.courierName && <Typography variant="body2">Курьер: {share.courierName}</Typography>}
    {share.point ? <Button href={mapUrl(share.point)} target="_blank" rel="noopener noreferrer">Открыть местоположение на карте</Button> : <Stack direction="row" flexWrap="wrap">
      {share.pickup && <Button href={mapUrl(share.pickup)} target="_blank" rel="noopener noreferrer">Точка забора</Button>}
      {share.destination && <Button href={mapUrl(share.destination)} target="_blank" rel="noopener noreferrer">Точка доставки</Button>}
    </Stack>}
    <Typography variant="caption" color="text.secondary">Снимок на {new Date(share.point?.timestamp || share.snapshotAt).toLocaleString('ru-RU')}</Typography>
  </Box>;
}
export function ChatMediaDialog({open, chatId, uid, busy, send, close, initialFile}: {open: boolean; chatId: string; uid: string; busy: boolean; send: Send; close: () => void; initialFile?: File}) {
  const [media, setMedia] = useState<PreparedChatMedia | null>(null), [preparing, setPreparing] = useState(false), [progress, setProgress] = useState(0), [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  const previewVideo = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {const video = previewVideo.current; return () => {video?.pause(); video?.removeAttribute("src"); video?.load();};}, [media]);
  useEffect(() => {
    const cancel = () => {if (document.visibilityState !== 'visible') controller.current?.abort();};
    document.addEventListener('visibilitychange', cancel);
    return () => {controller.current?.abort(); document.removeEventListener('visibilitychange', cancel);};
  }, []);
  useEffect(() => {controller.current?.abort(); setMedia(null); setError(''); setPreparing(false);}, [open, chatId, uid]);
  const prepare = async (file: File) => {
    controller.current?.abort(); const current = new AbortController(); controller.current = current;
    setPreparing(true); setProgress(0); setError(''); setMedia(null);
    try {
      const result = file.type.startsWith('image/') ? await compressChatPhoto(file, current.signal) : await compressChatVideo(file, current.signal, setProgress);
      if (!current.signal.aborted && auth.currentUser?.uid === uid) setMedia(result);
    } catch (failure: any) {if (controller.current === current) setError(failure.name === 'AbortError' ? 'Обработка отменена' : failure.message);}
    finally {if (controller.current === current) setPreparing(false);}
  };
  const stop = () => {controller.current?.abort(); previewVideo.current?.pause(); close();};
  useEffect(() => {if (open && initialFile) void prepare(initialFile);}, [open, initialFile, chatId, uid]);
  const url = media ? `data:${media.type === 'PHOTO' ? 'image/jpeg' : media.mime};base64,${media.base64}` : '';
  return <Dialog open={open} onClose={() => !busy && stop()} onPaste={event => {
    const file = pastedChatMedia(event.clipboardData);
    if (file) {event.preventDefault(); if (!busy) void prepare(file);}
  }} fullWidth maxWidth="sm"><DialogTitle>Фото или видео</DialogTitle><DialogContent>
    <Typography sx={{mb: 2}}>Фото сжимается до 200 КБ. Видео — до 30 секунд и 650 КБ. Сжатие ролика занимает примерно столько же времени, сколько он длится.</Typography>
    <Typography variant="body2" sx={{mb: 1}}>Вставьте скопированное фото или видео сочетанием Ctrl+V либо выберите файл. Если браузер вставляет только ссылку или имя файла, используйте «Выбрать файл».</Typography>
    <Button component="label" disabled={busy || preparing}>Выбрать файл<input hidden type="file" accept="image/*,video/*" onChange={event => {const file = event.target.files?.[0]; event.target.value = ''; if (file) void prepare(file);}} /></Button>
    {preparing && <><LinearProgress variant={progress ? 'determinate' : 'indeterminate'} value={progress} /><Typography>Сжатие… {progress ? `${progress}%` : ''}</Typography><Button onClick={() => controller.current?.abort()}>Отменить сжатие</Button></>}
    {error && <Alert severity="error">{error}</Alert>}
    {media && <Box sx={{mt: 2}}>{media.type === 'PHOTO' ? <Box component="img" src={url} alt="Предпросмотр сжатого фото" sx={{maxWidth: '100%', maxHeight: 360}} /> : <video ref={previewVideo} src={url} controls style={{maxWidth: '100%', maxHeight: 360}} />}<Typography variant="caption">После сжатия: {Math.ceil(media.base64.length * 3 / 4 / 1024)} КБ</Typography></Box>}
  </DialogContent><DialogActions><Button disabled={busy} onClick={stop}>Закрыть</Button><Button disabled={busy || preparing || !media} variant="contained" onClick={async () => {if (media && await send(media)) stop();}}>Отправить</Button></DialogActions></Dialog>;
}

type Option = {id: string; pickup: string; destination: string; status: string};
export function ChatShareDialog({open, chatId, uid, busy, initialDelivery = '', initialType = 'ORDER', initialSource = 'PICKUP', send, close}: {
  open: boolean; chatId: string; uid: string; busy: boolean; initialDelivery?: string; initialType?: string; initialSource?: string; send: Send; close: () => void;
}) {
  const [deliveryId, setDeliveryId] = useState(initialDelivery), [type, setType] = useState(initialType), [source, setSource] = useState(initialSource);
  const [options, setOptions] = useState<Option[]>([]), [preview, setPreview] = useState<DeliveryShare | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(false);
  const epoch = useRef(0);
  useEffect(() => {
    let active = true; epoch.current++; setPreview(null); setError(''); setOptions([]); setDeliveryId(initialDelivery); setType(initialType); setSource(initialSource);
    if (open && chatId) void httpsCallable(functions, 'adminChatDeliveryOptions')({chatId}).then(result => {
      if (active && auth.currentUser?.uid === uid) setOptions((result.data as {deliveries: Option[]}).deliveries);
    }).catch(failure => {if (active) setError(failure.message);});
    return () => {active = false; epoch.current++;};
  }, [open, chatId, uid, initialDelivery, initialType, initialSource]);
  useEffect(() => {epoch.current++; setPreview(null); setError(''); setLoading(false);}, [deliveryId, type, source]);
  const loadPreview = async () => {
    const request = ++epoch.current; setLoading(true); setError(''); setPreview(null);
    try {
      const result = await httpsCallable(functions, 'adminChatDeliveryPreview')({chatId, deliveryId: deliveryId.trim(), type, source});
      if (request === epoch.current && auth.currentUser?.uid === uid) setPreview((result.data as {share: DeliveryShare}).share);
    } catch (failure: any) {if (request === epoch.current) setError(failure.message);}
    finally {if (request === epoch.current) setLoading(false);}
  };
  return <Dialog open={open} onClose={() => !busy && close()} fullWidth maxWidth="sm"><DialogTitle>Поделиться заказом или местоположением</DialogTitle><DialogContent><Stack spacing={2} sx={{pt: 1}}>
    <TextField select label="Что отправить" value={type} disabled={busy} onChange={event => setType(event.target.value)}><MenuItem value="ORDER">Карточку заказа</MenuItem><MenuItem value="LOCATION">Местоположение доставки</MenuItem></TextField>
    {!!options.length && <TextField select label="Недавние заказы этого города" value={options.some(option => option.id === deliveryId) ? deliveryId : ''} disabled={busy} onChange={event => setDeliveryId(event.target.value)}><MenuItem value="">Выберите заказ</MenuItem>{options.map(option => <MenuItem key={option.id} value={option.id}>№{option.id} · {option.pickup || '—'} → {option.destination || '—'}</MenuItem>)}</TextField>}
    <TextField label="Номер заказа" value={deliveryId} disabled={busy} onChange={event => setDeliveryId(event.target.value)} helperText="Можно вставить номер более старого заказа" />
    {type === 'LOCATION' && <TextField select label="Точка на карте" value={source} disabled={busy} onChange={event => setSource(event.target.value)}><MenuItem value="PICKUP">Забор заказа</MenuItem><MenuItem value="DESTINATION">Доставка</MenuItem><MenuItem value="COURIER">Последнее местоположение курьера</MenuItem></TextField>}
    <Typography variant="caption">Отправится снимок данных на момент отправки. Назначение курьера не меняется.</Typography>
    {error && <Alert severity="error">{error}</Alert>}{preview && <DeliveryShareCard share={preview} />}
    {loading && <LinearProgress />}
  </Stack></DialogContent><DialogActions><Button disabled={busy} onClick={close}>Закрыть</Button><Button disabled={busy || loading || !deliveryId.trim()} onClick={() => void loadPreview()}>Предпросмотр</Button><Button variant="contained" disabled={busy || loading || !preview} onClick={async () => {if (preview && await send({type, deliveryId: deliveryId.trim(), ...(type === 'LOCATION' ? {source} : {})})) close();}}>Отправить в чат</Button></DialogActions></Dialog>;
}
