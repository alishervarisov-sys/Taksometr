import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider,
  List, ListItemButton, ListItemText, Stack, TextField, Typography} from '@mui/material';
import {GoogleAuthProvider, onAuthStateChanged, signInWithEmailAndPassword, signInWithPopup, signOut} from 'firebase/auth';
import {collection, doc, getDoc, limit, onSnapshot, orderBy, query, where} from 'firebase/firestore';
import {httpsCallable} from 'firebase/functions';
import {useLocation, useNavigate} from 'react-router-dom';
import {auth, db, functions} from '../firebase';
import {ChatMediaDialog, ChatShareDialog, DeliveryShareCard, DeliveryShare} from '../components/ChatSendDialogs';
import {disableAdminChatPush, enableAdminChatPush, setAdminChatPushSession} from '../adminPush';
import ZaKiSticker, {adminStickers} from '../components/ZaKiSticker';
import {pastedChatMedia} from '../utils/chatClipboard';

type Room = {id: string; kind: string; city: string; cityKey: string; title: string; names?: Record<string, string>; members: string[];
  lastText: string; sequence: number; updatedAt: number; blockedIds?: string[]; pinned?: {id: string; text: string}};
type Message = {id: string; senderId: string; senderName: string; senderAdmin?: boolean; text: string; type: string;
  sequence: number; createdAt: number; attachmentId?: string; stickerId?: string; deleted?: boolean; share?: DeliveryShare;
  poll?: {question: string; options: string[]; counts: number[]; closed: boolean}};
type Courier = {id: string; name: string; city: string; cityKey: string};
type Bootstrap = {actor: {id: string; name: string}; cityIds: string[]; cityKeys: string[]; couriers: Courier[]; vapidKey: string};
const call = async <T,>(name: string, data: object = {}) => (await httpsCallable(functions, name)(data)).data as T;

function Attachment({chatId, message, uid}: {chatId: string; message: Message; uid: string}) {
  const [url, setUrl] = useState(''), [error, setError] = useState('');
  const mediaElement = useRef<HTMLMediaElement | null>(null);
  const location = useLocation();
  useEffect(() => {
    const current = mediaElement.current;
    const pause = () => {if (document.visibilityState !== 'visible') current?.pause();};
    document.addEventListener('visibilitychange', pause);
    return () => {document.removeEventListener('visibilitychange', pause); current?.pause(); current?.removeAttribute('src'); current?.load();};
  }, [url]);
  useEffect(() => {if (location.pathname !== '/chats') mediaElement.current?.pause();}, [location.pathname]);
  const load = async () => {
    try {
      const snapshot = await getDoc(doc(db, 'courierChats', chatId, 'attachments', message.attachmentId!));
      const data = snapshot.data();
      if (auth.currentUser?.uid !== uid) return;
      if (!data || !['image/jpeg', 'audio/mp4', 'video/mp4', 'video/webm'].includes(data.mime) || typeof data.base64 !== 'string' || data.base64.length > 900000) throw Error('Вложение недоступно');
      setUrl(`data:${data.mime};base64,${data.base64}`);
    } catch (failure: any) { if (auth.currentUser?.uid === uid) setError(failure.message); }
  };
  return <Box>{!url ? <Button onClick={() => void load()}>Открыть {message.type === 'PHOTO' ? 'фото' : message.type === 'VIDEO' ? 'видео' : 'голосовое'}</Button> :
    message.type === 'PHOTO' ? <Box component="img" src={url} alt="Фото из чата" sx={{maxWidth: '100%', maxHeight: 340}} /> : message.type === 'VIDEO' ? <video ref={node => {mediaElement.current = node;}} controls src={url} preload="none" style={{maxWidth: '100%', maxHeight: 340}} /> : <audio ref={node => {mediaElement.current = node;}} controls src={url} preload="none" />}
    {error && <Typography color="error">{error}</Typography>}</Box>;
}

export default function CourierChats() {
  const location = useLocation(), navigate = useNavigate();
  const [uid, setUid] = useState(''), [config, setConfig] = useState<Bootstrap | null>(null), [checking, setChecking] = useState(true);
  const [rooms, setRooms] = useState<Room[]>([]), [selected, setSelected] = useState(''), [messages, setMessages] = useState<Message[]>([]);
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [draft, setDraft] = useState('');
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [notice, setNotice] = useState(''), [search, setSearch] = useState('');
  const [showPeers, setShowPeers] = useState(false), [showMembers, setShowMembers] = useState(false), [showPoll, setShowPoll] = useState(false);
  const [showMedia, setShowMedia] = useState(false), [showShare, setShowShare] = useState(false);
  const [showStickers, setShowStickers] = useState(false);
  useEffect(() => {setShowStickers(false);}, [uid, selected]);
  const [pastedMedia, setPastedMedia] = useState<{uid: string; chatId: string; file: File} | null>(null);
  useEffect(() => {setPastedMedia(null); setShowMedia(false);}, [uid, selected]);
  const shareParams = new URLSearchParams(location.search);
  const currentRoom = useRef(selected); currentRoom.current = selected;
  const [question, setQuestion] = useState(''), [options, setOptions] = useState(''), [pageSize, setPageSize] = useState(60);
  const [messagesLoading, setMessagesLoading] = useState(false), [read, setRead] = useState<Record<string, number>>({});
  const generation = useRef(0), retrySend = useRef<{key: string; id: string} | null>(null), bottom = useRef<HTMLDivElement>(null);
  const room = rooms.find(item => item.id === selected), visible = location.pathname === '/chats';
  const roomTitle = (item: Room) => item.kind === 'CITY' ? item.title : item.names?.[item.members.find(id => id !== uid) || ''] || 'Курьер';
  const load = useCallback(async () => {
    const request = generation.current;
    const result = await call<Bootstrap>('adminChatBootstrap');
    if (request === generation.current) {
      setConfig(result); setError('');
      const token = localStorage.getItem('adminChatPushToken');
      if (token) {
        await call('adminChatRegisterDevice', {token});
        if (request === generation.current) await setAdminChatPushSession(result.actor.id);
      }
    }
  }, []);
  useEffect(() => onAuthStateChanged(auth, user => {
    const request = ++generation.current;
    setBusy(false); setError(''); setNotice('');
    setUid(user?.uid || ''); setConfig(null); setRooms([]); setMessages([]); setSelected(''); setDraft(''); setRead({}); setChecking(true);
    setShowPeers(false); setShowMembers(false); setShowPoll(false); setShowMedia(false); setShowShare(false); retrySend.current = null;
    void setAdminChatPushSession(null);
    if (!user) { setChecking(false); return; }
    void load().catch((failure: any) => { if (request === generation.current) setError(failure.message); })
      .finally(() => { if (request === generation.current) setChecking(false); });
  }), [load]);
  useEffect(() => {
    if (!config || !uid) return;
    let active = true;
    const parts = new Map<string, Room[]>();
    const merge = (key: string, values: Room[]) => {
      if (!active) return;
      parts.set(key, values);
      setRooms([...new Map([...parts.values()].flat().map(item => [item.id, item])).values()]
        .sort((a, b) => Number(b.kind === 'CITY') - Number(a.kind === 'CITY') || b.updatedAt - a.updatedAt));
    };
    const fail = (failure: Error) => { if (active) { setError(failure.message); setRooms([]); setMessages([]); } };
    const stops = config.cityIds.map(id => onSnapshot(doc(db, 'courierChats', id), snapshot => {
      merge(id, snapshot.exists() ? [{...snapshot.data(), id: snapshot.id} as Room] : []);
    }, fail));
    config.cityKeys.forEach(key => stops.push(onSnapshot(query(collection(db, 'courierChats'), where('cityKey', '==', key), where('members', 'array-contains', uid)), snapshot => {
      merge(`dm:${key}`, snapshot.docs.map(item => ({...item.data(), id: item.id} as Room)));
    }, fail)));
    return () => { active = false; stops.forEach(stop => stop()); };
  }, [config, uid]);
  useEffect(() => {
    if (!uid || !config) return;
    const stops = rooms.map(item => onSnapshot(doc(db, 'courierChats', item.id, 'receipts', uid), snapshot => {
      setRead(previous => ({...previous, [item.id]: Number(snapshot.get('sequence') || 0)}));
    }, failure => setError(failure.message)));
    return () => stops.forEach(stop => stop());
  }, [uid, config, rooms.map(item => item.id).sort().join('|')]);
  useEffect(() => {
    const requested = new URLSearchParams(location.search).get('chatId');
    if (requested && rooms.some(item => item.id === requested)) setSelected(requested);
    else if (!selected && rooms.length) setSelected(rooms[0].id);
  }, [location.search, rooms, selected]);
  useEffect(() => { setDraft(''); setPageSize(60); retrySend.current = null; setShowMedia(false); }, [selected]);
  useEffect(() => {if (config && shareParams.get('deliveryId') && ['ORDER', 'LOCATION'].includes(shareParams.get('share') || '')) setShowShare(true);}, [config?.actor.id, location.search]);
  useEffect(() => {
    setMessages([]);
    if (!selected || !config || !uid) return;
    setMessagesLoading(true);
    let active = true;
    const stop = onSnapshot(query(collection(db, 'courierChats', selected, 'messages'), orderBy('sequence', 'desc'), limit(pageSize)), snapshot => {
      if (active) { setMessages(snapshot.docs.map(item => ({...item.data(), id: item.id} as Message)).reverse()); setMessagesLoading(false); }
    }, failure => { if (active) { setError(failure.message); setMessagesLoading(false); setMessages([]); } });
    return () => { active = false; stop(); };
  }, [selected, pageSize, config, uid]);
  const latest = messages[messages.length - 1]?.sequence || 0;
  useEffect(() => { if (visible) bottom.current?.scrollIntoView({behavior: 'smooth', block: 'nearest'}); }, [selected, latest, visible]);
  useEffect(() => {
    if (!visible || !selected || !latest) return;
    const acknowledge = () => {
      if (document.visibilityState === 'visible' && document.hasFocus()) void call('adminChatRead', {chatId: selected, sequence: latest}).catch(() => {});
    };
    acknowledge(); window.addEventListener('focus', acknowledge); document.addEventListener('visibilitychange', acknowledge);
    return () => { window.removeEventListener('focus', acknowledge); document.removeEventListener('visibilitychange', acknowledge); };
  }, [visible, selected, latest]);
  const action = async (task: () => Promise<unknown>) => {
    const request = generation.current;
    setBusy(true); setError(''); setNotice('');
    try { await task(); return request === generation.current; } catch (failure: any) { if (request === generation.current) setError(failure.message); return false; }
    finally { if (request === generation.current) setBusy(false); }
  };
  const send = (payload: object) => action(async () => {
    const key = JSON.stringify([selected, payload]);
    if (retrySend.current?.key !== key) retrySend.current = {key, id: crypto.randomUUID()};
    await call('adminChatSend', {...payload, chatId: selected, messageId: retrySend.current.id});
    if (auth.currentUser?.uid === uid && currentRoom.current === selected) { retrySend.current = null; setDraft(''); setShowPoll(false); }
  });
  const moderate = (data: object) => action(() => call('adminChatModerate', {chatId: selected, ...data}));
  const choose = (id: string) => { setSelected(id); const params = new URLSearchParams(location.search); params.set('chatId', id); navigate(`/chats?${params}`, {replace: true}); };
  const closeShare = () => {setShowShare(false); navigate(`/chats?chatId=${encodeURIComponent(selected)}`, {replace: true});};

  if (checking) return <CircularProgress aria-label="Загрузка чатов" />;
  if (!config) return <Box sx={{maxWidth: 480}}><Typography variant="h5" fontWeight={700}>Чаты курьеров</Typography>
    <Typography sx={{my: 2}}>Войдите в подтверждённую учётную запись администратора. Подходит аккаунт с доступом к заявкам курьеров.</Typography>
    {error && <Alert severity="error">{error}</Alert>}
    <Stack component="form" spacing={2} sx={{mt: 2}} onSubmit={event => {event.preventDefault(); void action(() => signInWithEmailAndPassword(auth, email.trim(), password).finally(() => setPassword('')));}}>
      <TextField label="Email администратора" type="email" autoComplete="username" value={email} onChange={event => setEmail(event.target.value)} />
      <TextField label="Пароль" type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} />
      <Button type="submit" variant="contained" disabled={busy}>Войти</Button>
      <Button disabled={busy} onClick={() => void action(() => {const provider = new GoogleAuthProvider(); provider.setCustomParameters({prompt: 'select_account'}); return signInWithPopup(auth, provider);})}>Войти через Google</Button>
      {uid && <Button onClick={() => void action(async () => {await disableAdminChatPush(); await signOut(auth);})}>Сменить аккаунт</Button>}
    </Stack></Box>;
  return <Box>
    <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1} sx={{mb: 2}}>
      <Typography variant="h5" fontWeight={700}>Чаты курьеров</Typography>
      <Stack direction="row" gap={1}><Button disabled={busy} onClick={() => void action(async () => {await enableAdminChatPush(config.vapidKey); setNotice('Уведомления о сообщениях включены');})}>Включить push</Button>
        <Button disabled={busy} onClick={() => setShowPeers(true)}>Написать курьеру</Button><Button disabled={busy} onClick={() => void action(load)}>Обновить</Button></Stack>
    </Stack>
    {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}{notice && <Alert severity="success" onClose={() => setNotice('')}>{notice}</Alert>}
    <Box sx={{display: 'grid', gridTemplateColumns: {xs: '1fr', md: '300px minmax(0, 1fr)'}, bgcolor: 'background.paper', borderRadius: 2, height: {md: 'calc(100vh - 200px)'}, minHeight: 540, overflow: 'hidden'}}>
      <Box sx={{borderRight: {md: '1px solid'}, borderColor: 'divider', overflowY: 'auto', maxHeight: {xs: 220, md: 'none'}}}>
        <TextField size="small" label="Найти чат" value={search} onChange={event => setSearch(event.target.value)} sx={{m: 2, width: 'calc(100% - 32px)'}} />
        <List>{rooms.filter(item => roomTitle(item).toLowerCase().includes(search.toLowerCase())).map(item => <ListItemButton key={item.id} selected={selected === item.id} onClick={() => choose(item.id)}>
          <ListItemText primary={roomTitle(item)} secondary={item.lastText || (item.kind === 'CITY' ? 'Общий чат города · Админ участвует' : 'Личная переписка')} secondaryTypographyProps={{noWrap: true}} />
          {item.sequence > (read[item.id] || 0) && <Chip size="small" color="primary" label={Math.min(99, item.sequence - (read[item.id] || 0))} />}
        </ListItemButton>)}</List>
        {!rooms.length && <Typography sx={{p: 2}}>Группы появятся после назначения курьерам города.</Typography>}
      </Box>
      <Box sx={{display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 500, overflow: 'hidden'}}>
        {!room ? <Typography sx={{p: 3}}>Выберите городской чат или курьера.</Typography> : <>
          <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{px: 2, py: 1}}><Box><Typography fontWeight={700}>{roomTitle(room)}</Typography><Typography variant="caption">{room.kind === 'CITY' ? `${room.city} · Группа с администратором` : 'Личная переписка с курьером'}</Typography></Box>
            {room.kind === 'CITY' && <Stack direction="row"><Button disabled={busy} onClick={() => setShowMembers(true)}>Участники</Button><Button disabled={busy} onClick={() => {setQuestion(''); setOptions(''); setShowPoll(true);}}>Опрос</Button></Stack>}
          </Stack><Divider />
          {room.pinned && <Alert severity="info" icon={false} action={<Button disabled={busy} onClick={() => void moderate({action: 'UNPIN'})}>Открепить</Button>}>📌 {room.pinned.text}</Alert>}
          <Box sx={{flex: 1, overflowY: 'auto', px: {xs: 1, md: 3}, py: 2, bgcolor: '#f4f8ff'}}>
            {messagesLoading && <CircularProgress size={22} />}
            {messages.length >= pageSize && <Button onClick={() => setPageSize(previous => previous + 60)}>Предыдущие сообщения</Button>}
            {!messagesLoading && !messages.length && <Typography color="text.secondary">Начните общение с курьерами.</Typography>}
            {messages.map(message => <Box key={message.id} sx={{display: 'flex', justifyContent: message.senderId === uid ? 'flex-end' : 'flex-start', mb: 1.5}}>
              <Box sx={{maxWidth: '85%', bgcolor: message.senderId === uid ? '#d9f4e3' : 'white', borderRadius: 2, px: 2, py: 1}}>
                <Typography variant="caption" fontWeight={700}>{message.senderName}{message.senderAdmin ? ' · Админ' : ''}</Typography>
                {message.poll ? <Box><Typography fontWeight={700}>{message.poll.question}</Typography>
                  {message.poll.options.map((option, index) => <Button key={index} fullWidth variant="outlined" sx={{my: .5, justifyContent: 'space-between'}} disabled={busy || message.poll?.closed}
                    onClick={() => void action(() => call('courierChatVote', {chatId: selected, messageId: message.id, option: index}))}>{option} · {message.poll!.counts[index] || 0}</Button>)}
                  <Typography variant="caption">{message.poll.closed ? 'Опрос закрыт' : 'Выберите вариант. Голос можно изменить.'}</Typography></Box> : message.share ? <DeliveryShareCard share={message.share} /> : message.type === 'STICKER' && !message.deleted ? <ZaKiSticker id={message.stickerId} fallback={message.text} /> : <Typography sx={{whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}}>{message.text}</Typography>}
                {message.attachmentId && <Attachment key={`${uid}/${selected}/${message.id}`} uid={uid} chatId={selected} message={message} />}
                <Typography variant="caption" display="block" color="text.secondary">{new Date(message.createdAt).toLocaleString('ru-RU')}</Typography>
                {room.kind === 'CITY' && !message.deleted && <Stack direction="row" flexWrap="wrap"><Button size="small" disabled={busy} onClick={() => void moderate({action: 'PIN', messageId: message.id})}>Закрепить</Button>
                  {message.poll && !message.poll.closed && <Button size="small" disabled={busy} onClick={() => void moderate({action: 'CLOSE_POLL', messageId: message.id})}>Закрыть опрос</Button>}
                  <Button size="small" color="error" disabled={busy} onClick={() => {if (window.confirm('Удалить сообщение у всех участников?')) void moderate({action: 'DELETE', messageId: message.id});}}>Удалить</Button></Stack>}
              </Box></Box>)}<div ref={bottom} />
          </Box>
          <Stack direction="row" gap={1} flexWrap="wrap" sx={{px: 2, pt: 1}}><Button disabled={busy} onClick={() => setShowMedia(true)}>Фото / видео</Button><Button disabled={busy} onClick={() => setShowStickers(true)}>Смайлики админа</Button><Button disabled={busy} onClick={() => setShowShare(true)}>Поделиться заказом / картой</Button></Stack>
          <Stack component="form" direction="row" gap={1} sx={{p: 2}} onSubmit={event => {event.preventDefault(); void send({text: draft});}}>
            <TextField fullWidth multiline maxRows={4} size="small" label="Сообщение" value={draft} onChange={event => setDraft(event.target.value)} onPaste={event => {
              const file = pastedChatMedia(event.clipboardData);
              if (file && !busy) {event.preventDefault(); setPastedMedia({uid, chatId: selected, file}); setShowMedia(true);}
            }} inputProps={{maxLength: 2000}} disabled={busy} />
            <Button variant="contained" type="submit" disabled={busy || !draft.trim()}>Отправить</Button>
          </Stack>
        </>}
      </Box>
    </Box>
    <Dialog open={showStickers && !!room} onClose={() => !busy && setShowStickers(false)} fullWidth maxWidth="sm"><DialogTitle>Смайлики ZaKi · Админ</DialogTitle><DialogContent>
      <Typography variant="body2">Нажмите на смайлик, чтобы отправить его в выбранный чат.</Typography>
      <Stack direction="row" flexWrap="wrap" justifyContent="center">{Object.entries(adminStickers).map(([id, label]) => <Button key={id} aria-label={`Отправить: ${label}`} disabled={busy} onClick={async () => {if (await send({type: 'STICKER', stickerId: id})) setShowStickers(false);}}><ZaKiSticker id={id} fallback={label} /></Button>)}</Stack>
    </DialogContent><DialogActions><Button disabled={busy} onClick={() => setShowStickers(false)}>Закрыть</Button></DialogActions></Dialog>
    <ChatMediaDialog key={`media:${uid}/${selected}`} open={showMedia && !!room} chatId={selected} uid={uid} busy={busy} send={send} initialFile={pastedMedia?.uid === uid && pastedMedia.chatId === selected ? pastedMedia.file : undefined} close={() => {setShowMedia(false); setPastedMedia(null);}} />
    <ChatShareDialog key={`share:${uid}/${selected}`} open={showShare && !!room} chatId={selected} uid={uid} busy={busy} send={send} close={closeShare}
      initialDelivery={shareParams.get("deliveryId") || ""} initialType={shareParams.get("share") === "LOCATION" ? "LOCATION" : "ORDER"} initialSource={shareParams.get("source") || "PICKUP"} />
    <Dialog open={showPeers} onClose={() => !busy && setShowPeers(false)} fullWidth maxWidth="sm"><DialogTitle>Написать курьеру</DialogTitle><DialogContent>
      <List>{config.couriers.map(courier => <ListItemButton key={courier.id} disabled={busy} onClick={() => void action(async () => {const result = await call<{chatId: string}>('adminChatOpen', {courierId: courier.id}); if (auth.currentUser?.uid === uid) {choose(result.chatId); setShowPeers(false);}})}><ListItemText primary={courier.name} secondary={courier.city} /></ListItemButton>)}</List>
    </DialogContent><DialogActions><Button onClick={() => setShowPeers(false)}>Закрыть</Button></DialogActions></Dialog>
    <Dialog open={showMembers && !!room} onClose={() => !busy && setShowMembers(false)} fullWidth maxWidth="sm"><DialogTitle>Участники · {room?.city}</DialogTitle><DialogContent>
      <Typography sx={{mb: 2}}>{config.actor.name} · Администратор группы</Typography>
      {config.couriers.filter(courier => courier.cityKey === room?.cityKey).map(courier => {
        const blocked = room?.blockedIds?.includes(courier.id);
        return <Stack key={courier.id} direction="row" alignItems="center" justifyContent="space-between" sx={{py: 1}}><Typography>{courier.name}{blocked ? ' · Отправка ограничена' : ''}</Typography>
          <Button color={blocked ? 'primary' : 'error'} disabled={busy} onClick={() => void moderate({action: blocked ? 'UNBLOCK' : 'BLOCK', courierId: courier.id})}>{blocked ? 'Разблокировать' : 'Запретить отправку'}</Button></Stack>;
      })}
    </DialogContent><DialogActions><Button onClick={() => setShowMembers(false)}>Закрыть</Button></DialogActions></Dialog>
    <Dialog open={showPoll} onClose={() => !busy && setShowPoll(false)} fullWidth maxWidth="sm"><DialogTitle>Новый опрос</DialogTitle><DialogContent><Stack spacing={2} sx={{pt: 1}}>
      <TextField label="Вопрос" value={question} onChange={event => setQuestion(event.target.value)} inputProps={{maxLength: 300}} />
      <TextField label="Варианты — каждый с новой строки" multiline minRows={4} value={options} onChange={event => setOptions(event.target.value)} helperText="От 2 до 8 вариантов. Один голос от участника, с возможностью изменить выбор." />
    </Stack></DialogContent><DialogActions><Button disabled={busy} onClick={() => setShowPoll(false)}>Отмена</Button><Button variant="contained" disabled={busy || !question.trim() || options.split('\n').filter(item => item.trim()).length < 2} onClick={() => void send({type: 'POLL', question, options: options.split('\n').map(item => item.trim()).filter(Boolean)})}>Опубликовать</Button></DialogActions></Dialog>
  </Box>;
}
