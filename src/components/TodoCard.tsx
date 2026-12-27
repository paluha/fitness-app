'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronRight, MoreHorizontal, Plus, Trash2, X } from 'lucide-react';
import { TxDialog } from './TxDialog';
import { TodoCalendar } from './TodoCalendar';
import type { TodoItemDto, TodoState, TodoTopicDto } from '@/lib/todo';

/**
 * To-Do (панель из шапки, см. TodoQuick): темы, которые заводит сам человек
 * («Дела», «Здоровье», «Купить»…), в каждой — пункты с галочкой. Те же темы
 * видит Алиса в Telegram и складывает туда то, что ей написали.
 *
 * Список компактный: темы свёрнуты в строки с первыми пунктами, тап
 * раскрывает тему. Сделанные уходят вниз темы под «Сделано».
 */

const SUGGESTED = ['Дела', 'Здоровье', 'Купить', 'Хочу'];
const NO_TOPIC = '__none__';
const OPEN_KEY = 'todo_open_topics';
const IMPORT_SKIP_KEY = 'todo_planner_skip';
const TAB_KEY = 'todo_tab';

type Op = Record<string, unknown> & { op: string };
type PlannerTodo = { id: string; title: string };

let tempSeq = 0;

function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10, m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
}

function readSet(key: string): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(key) || '[]')); } catch { return new Set(); }
}

export function TodoCard({ plannerTodos, onPlannerImported, open, onClose, onCount }: {
  /** Дела без даты из Планера — их можно перенести сюда одним нажатием. */
  plannerTodos: PlannerTodo[];
  onPlannerImported: (ids: string[]) => void;
  /** Панель на экране: при открытии подтягиваем свежее (пишет и Алиса). */
  open: boolean;
  onClose: () => void;
  /** Число открытых пунктов — для значка на кнопке в шапке. */
  onCount: (n: number) => void;
}) {
  const [data, setData] = useState<TodoState | null>(null);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState('');
  const [openTopics, setOpenTopics] = useState<Set<string>>(new Set());
  const [doneOpen, setDoneOpen] = useState<Set<string>>(new Set());
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [itemDlg, setItemDlg] = useState<TodoItemDto | null>(null);
  const [topicDlg, setTopicDlg] = useState<TodoTopicDto | 'new' | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importSkip, setImportSkip] = useState(0);
  const [tab, setTab] = useState<'lists' | 'cal'>('lists');

  // Ответ сервера применяем только от последнего запроса: два быстрых
  // нажатия иначе могли бы вернуть экран к состоянию после первого.
  const seqRef = useRef(0);
  const pendingRef = useRef(0);

  // Настройки вида из памяти телефона — один раз при открытии.
  useEffect(() => {
    setOpenTopics(readSet(OPEN_KEY));
    try {
      setImportSkip(Number(localStorage.getItem(IMPORT_SKIP_KEY) || 0));
      if (localStorage.getItem(TAB_KEY) === 'cal') setTab('cal');
    } catch { /* нет доступа к памяти — значения по умолчанию */ }
  }, []);

  const pickTab = (t: 'lists' | 'cal') => {
    setTab(t);
    setError('');
    try { localStorage.setItem(TAB_KEY, t); } catch { /* не страшно */ }
  };

  const load = useCallback(async () => {
    if (pendingRef.current > 0) return;
    const seq = ++seqRef.current;
    try {
      const r = await fetch('/api/todo', { cache: 'no-store' });
      if (!r.ok) throw new Error(String(r.status));
      const next = (await r.json()) as TodoState;
      if (seq === seqRef.current && pendingRef.current === 0) { setData(next); setFailed(false); }
    } catch {
      if (seq === seqRef.current) setFailed(true);
    }
  }, []);

  // Пункты добавляет и Алиса из Telegram: подтягиваем при возврате в
  // приложение и раз в минуту, пока экран открыт.
  useEffect(() => {
    void load();
    const onVisible = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', onVisible);
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 60000);
    return () => { document.removeEventListener('visibilitychange', onVisible); clearInterval(timer); };
  }, [load]);

  useEffect(() => { if (open) void load(); }, [open, load]);

  const openCount = data ? data.items.filter(i => !i.done).length : null;
  useEffect(() => { if (openCount !== null) onCount(openCount); }, [openCount, onCount]);

  /** Действие: сразу на экране, потом на сервере; ответ сервера — истина. */
  const send = useCallback(async (op: Op, optimistic?: (s: TodoState) => TodoState) => {
    if (optimistic) setData(s => (s ? optimistic(s) : s));
    setError('');
    const seq = ++seqRef.current;
    pendingRef.current++;
    try {
      const r = await fetch('/api/todo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(op) });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) {
        setError(r.status === 409 ? (op.op.startsWith('habit') ? 'Такое занятие уже есть' : 'Такая тема уже есть') : 'Не сохранилось — проверьте интернет и попробуйте ещё раз');
        return false;
      }
      if (seq === seqRef.current) setData(body as TodoState);
      return true;
    } catch {
      setError('Не сохранилось — проверьте интернет и попробуйте ещё раз');
      return false;
    } finally {
      pendingRef.current--;
      // Ошибка: возвращаем то, что на самом деле лежит на сервере.
      if (pendingRef.current === 0 && seq === seqRef.current) void load();
    }
  }, [load]);

  const toggleTopic = (key: string) => {
    setOpenTopics(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      try { localStorage.setItem(OPEN_KEY, JSON.stringify([...next])); } catch { /* не страшно */ }
      return next;
    });
  };

  const addItem = (topicKey: string) => {
    const title = (draft[topicKey] || '').trim();
    if (!title) return;
    const topicId = topicKey === NO_TOPIC ? null : topicKey;
    setDraft(d => ({ ...d, [topicKey]: '' }));
    const temp: TodoItemDto = { id: 'tmp' + ++tempSeq, topicId, title, done: false, doneAt: null, createdAt: new Date().toISOString(), source: 'app' };
    void send({ op: 'item.create', topicId, title }, s => ({ ...s, items: [...s.items, temp] }));
  };

  const toggleDone = (item: TodoItemDto) => {
    const done = !item.done;
    void send({ op: 'item.update', id: item.id, done }, s => ({
      ...s,
      items: s.items.map(i => (i.id === item.id ? { ...i, done, doneAt: done ? new Date().toISOString() : null } : i)),
    }));
  };

  const createTopic = async (name: string) => {
    const ok = await send({ op: 'topic.create', name });
    return ok;
  };

  const head = (
    <div className="td-head">
      <div className="td-title">
        <h4>To-Do</h4>
        {!!openCount && <span className="tx-badge">{openCount}</span>}
      </div>
      <div className="td-headbtns">
        {data && tab === 'lists' && data.topics.length > 0 && (
          <button type="button" className="td-iconbtn" onClick={() => setTopicDlg('new')} aria-label="Новая тема">
            <Plus size={17} />
          </button>
        )}
        <button type="button" className="td-iconbtn" onClick={onClose} aria-label="Закрыть To-Do">
          <X size={18} />
        </button>
      </div>
    </div>
  );

  if (!data) {
    return (
      <div className="td-panel" aria-busy={!failed}>
        {head}
        {failed
          ? <p className="td-note">Список не загрузился. <button type="button" className="td-link" onClick={() => void load()}>Повторить</button></p>
          : <p className="td-note">Загружаю…</p>}
      </div>
    );
  }

  const groups: { key: string; topic: TodoTopicDto | null }[] = [
    ...(data.items.some(i => !i.topicId && !i.done) ? [{ key: NO_TOPIC, topic: null }] : []),
    ...data.topics.map(t => ({ key: t.id, topic: t })),
  ];
  const showImport = plannerTodos.length > 0 && plannerTodos.length !== importSkip;
  const suggestions = SUGGESTED.filter(n => !data.topics.some(t => t.name.toLowerCase() === n.toLowerCase()));

  return (
    <div className="td-panel">
      {head}
      <div className="td-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'lists'} className={tab === 'lists' ? 'is-on' : undefined} onClick={() => pickTab('lists')}>Списки</button>
        <button type="button" role="tab" aria-selected={tab === 'cal'} className={tab === 'cal' ? 'is-on' : undefined} onClick={() => pickTab('cal')}>Календарь</button>
      </div>

      {tab === 'cal' && <TodoCalendar habits={data.habits} marks={data.marks} send={send} />}

      {tab === 'lists' && (<>
          {groups.length === 0 && (
            <div className="td-empty">
              <p className="td-note">Заведите темы и складывайте в них, что нужно сделать или что хочется. Алиса в Telegram пишет в те же темы.</p>
              <div className="td-chips">
                {suggestions.map(n => (
                  <button key={n} type="button" onClick={() => void createTopic(n)}><Plus size={13} /> {n}</button>
                ))}
                <button type="button" onClick={() => setTopicDlg('new')}>Своя тема…</button>
              </div>
            </div>
          )}

          {groups.map(({ key, topic }) => {
            const items = data.items.filter(i => (key === NO_TOPIC ? !i.topicId : i.topicId === key));
            const open = items.filter(i => !i.done);
            const done = items.filter(i => i.done);
            const isOpen = openTopics.has(key);
            const name = topic ? topic.name : 'Без темы';
            return (
              <div key={key} className={'td-topic' + (isOpen ? ' is-open' : '') + (topic ? '' : ' is-unsorted')}>
                <div className="td-topicrow">
                  <button type="button" className="td-topicbtn" onClick={() => toggleTopic(key)} aria-expanded={isOpen}>
                    <b>{name}</b>
                    {!isOpen && <span className="td-preview">{open.map(i => i.title).join(', ')}</span>}
                    <span className="td-count">{open.length || ''}</span>
                    {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                  </button>
                  {isOpen && topic && (
                    <button type="button" className="td-iconbtn" onClick={() => setTopicDlg(topic)} aria-label={`Тема «${name}»: переименовать, переставить, удалить`}>
                      <MoreHorizontal size={17} />
                    </button>
                  )}
                </div>

                {isOpen && (
                  <div className="td-body">
                    {open.length === 0 && done.length === 0 && <p className="td-note">Пусто. Впишите первый пункт.</p>}
                    <ul className="td-list">
                      {open.map(item => (
                        <TodoRow key={item.id} item={item} onToggle={toggleDone} onOpen={setItemDlg} />
                      ))}
                    </ul>
                    {key !== NO_TOPIC && (
                      <form className="td-add" onSubmit={e => { e.preventDefault(); addItem(key); }}>
                        <Plus size={16} aria-hidden />
                        <input
                          type="text"
                          enterKeyHint="done"
                          maxLength={300}
                          placeholder={`Добавить в «${name}»`}
                          value={draft[key] || ''}
                          onChange={e => setDraft(d => ({ ...d, [key]: e.target.value }))}
                        />
                        {(draft[key] || '').trim() && <button type="submit" className="td-addbtn">Добавить</button>}
                      </form>
                    )}
                    {done.length > 0 && (
                      <div className="td-done">
                        <button type="button" className="td-link" onClick={() => setDoneOpen(prev => {
                          const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n;
                        })}>
                          Сделано ({done.length}) {doneOpen.has(key) ? '▾' : '▸'}
                        </button>
                        {doneOpen.has(key) && (
                          <>
                            <ul className="td-list is-done">
                              {done.map(item => <TodoRow key={item.id} item={item} onToggle={toggleDone} onOpen={setItemDlg} />)}
                            </ul>
                            <button type="button" className="td-link is-quiet" onClick={() => void send(
                              { op: 'items.clearDone', topicId: key === NO_TOPIC ? null : key },
                              s => ({ ...s, items: s.items.filter(i => !(i.done && (key === NO_TOPIC ? !i.topicId : i.topicId === key))) }),
                            )}>Убрать сделанные</button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {showImport && (
            <div className="td-import">
              <span>В Планере {plannerTodos.length} {plural(plannerTodos.length, 'дело', 'дела', 'дел')} без даты</span>
              <button type="button" className="td-link" onClick={() => setImportOpen(true)}>Перенести сюда</button>
              <button type="button" className="td-link is-quiet" onClick={() => {
                setImportSkip(plannerTodos.length);
                try { localStorage.setItem(IMPORT_SKIP_KEY, String(plannerTodos.length)); } catch { /* не страшно */ }
              }}>Не надо</button>
            </div>
          )}
      </>)}

      {error && <p className="td-error" role="alert">{error}</p>}

      {itemDlg && (
        <ItemDialog
          item={itemDlg}
          topics={data.topics}
          onClose={() => setItemDlg(null)}
          onSave={(title, topicId) => {
            const it = itemDlg;
            setItemDlg(null);
            if (title === it.title && topicId === it.topicId) return;
            void send({ op: 'item.update', id: it.id, title, topicId }, s => ({
              ...s, items: s.items.map(i => (i.id === it.id ? { ...i, title, topicId } : i)),
            }));
          }}
          onDelete={() => {
            const it = itemDlg;
            setItemDlg(null);
            void send({ op: 'item.delete', id: it.id }, s => ({ ...s, items: s.items.filter(i => i.id !== it.id) }));
          }}
        />
      )}

      {topicDlg && (
        <TopicDialog
          topic={topicDlg === 'new' ? null : topicDlg}
          isFirst={topicDlg !== 'new' && data.topics[0]?.id === topicDlg.id}
          isLast={topicDlg !== 'new' && data.topics[data.topics.length - 1]?.id === topicDlg.id}
          itemCount={topicDlg === 'new' ? 0 : data.items.filter(i => i.topicId === topicDlg.id).length}
          onClose={() => setTopicDlg(null)}
          onSave={async name => {
            if (topicDlg === 'new') {
              if (await createTopic(name)) setTopicDlg(null);
            } else {
              const t = topicDlg;
              setTopicDlg(null);
              if (name !== t.name) void send({ op: 'topic.rename', id: t.id, name }, s => ({ ...s, topics: s.topics.map(x => (x.id === t.id ? { ...x, name } : x)) }));
            }
          }}
          onMove={dir => {
            if (topicDlg === 'new') return;
            void send({ op: 'topic.move', id: topicDlg.id, dir }, s => {
              const list = [...s.topics];
              const i = list.findIndex(x => x.id === topicDlg.id);
              const j = dir === 'up' ? i - 1 : i + 1;
              if (i < 0 || j < 0 || j >= list.length) return s;
              [list[i], list[j]] = [list[j], list[i]];
              return { ...s, topics: list };
            });
          }}
          onDelete={() => {
            if (topicDlg === 'new') return;
            const t = topicDlg;
            setTopicDlg(null);
            void send({ op: 'topic.delete', id: t.id }, s => ({
              ...s,
              topics: s.topics.filter(x => x.id !== t.id),
              items: s.items.filter(i => i.topicId !== t.id),
            }));
          }}
        />
      )}

      {importOpen && (
        <ImportDialog
          todos={plannerTodos}
          topics={data.topics}
          onClose={() => setImportOpen(false)}
          onImport={async (topicId, newName) => {
            let target = topicId;
            if (newName) {
              const r = await fetch('/api/todo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'topic.create', name: newName }) });
              const s = (await r.json().catch(() => null)) as TodoState | null;
              target = r.ok && s ? s.topics.find(t => t.name.toLowerCase() === newName.toLowerCase())?.id ?? null : null;
              if (!target) { setError(r.status === 409 ? 'Такая тема уже есть' : 'Не получилось создать тему'); return; }
            }
            const ok = await send({ op: 'items.import', topicId: target, titles: plannerTodos.map(t => t.title) });
            if (ok) {
              onPlannerImported(plannerTodos.map(t => t.id));
              setImportOpen(false);
              if (target) setOpenTopics(prev => new Set(prev).add(target!));
            }
          }}
        />
      )}
    </div>
  );
}

function TodoRow({ item, onToggle, onOpen }: { item: TodoItemDto; onToggle: (i: TodoItemDto) => void; onOpen: (i: TodoItemDto) => void }) {
  return (
    <li className={'td-item' + (item.done ? ' is-done' : '')}>
      <button type="button" className={'td-check' + (item.done ? ' is-on' : '')} onClick={() => onToggle(item)}
        aria-label={(item.done ? 'Вернуть: ' : 'Сделано: ') + item.title} aria-pressed={item.done}>
        {item.done && <Check size={14} strokeWidth={3} />}
      </button>
      <button type="button" className="td-text" onClick={() => onOpen(item)}>{item.title}</button>
    </li>
  );
}

function ItemDialog({ item, topics, onClose, onSave, onDelete }: {
  item: TodoItemDto;
  topics: TodoTopicDto[];
  onClose: () => void;
  onSave: (title: string, topicId: string | null) => void;
  onDelete: () => void;
}) {
  const [title, setTitle] = useState(item.title);
  const [topicId, setTopicId] = useState<string | null>(item.topicId);
  const clean = title.replace(/\s+/g, ' ').trim();
  return (
    <TxDialog title="Пункт" onClose={onClose}>
      <form className="planner-form" onSubmit={e => { e.preventDefault(); if (clean) onSave(clean, topicId); }}>
        <label>Текст
          <textarea value={title} maxLength={300} rows={2} onChange={e => setTitle(e.target.value)} />
        </label>
        <span className="field-label">Тема</span>
        <div className="chips">
          {topics.map(t => (
            <button key={t.id} type="button" className={topicId === t.id ? 'is-on' : undefined} onClick={() => setTopicId(t.id)}>{t.name}</button>
          ))}
          {!item.topicId && (
            <button type="button" className={topicId === null ? 'is-on' : undefined} onClick={() => setTopicId(null)}>Без темы</button>
          )}
        </div>
        <div className="form-actions">
          <button type="button" className="delete" aria-label="Удалить пункт" onClick={onDelete}><Trash2 size={18} /></button>
          <button type="submit" className="primary" disabled={!clean}>Сохранить</button>
        </div>
      </form>
    </TxDialog>
  );
}

function TopicDialog({ topic, isFirst, isLast, itemCount, onClose, onSave, onMove, onDelete }: {
  topic: TodoTopicDto | null;
  isFirst: boolean;
  isLast: boolean;
  itemCount: number;
  onClose: () => void;
  onSave: (name: string) => void;
  onMove: (dir: 'up' | 'down') => void;
  onDelete: () => void;
}) {
  const [name, setName] = useState(topic?.name ?? '');
  const [confirm, setConfirm] = useState(false);
  const clean = name.replace(/\s+/g, ' ').trim();
  return (
    <TxDialog title={topic ? 'Тема' : 'Новая тема'} onClose={onClose}>
      <form className="planner-form" onSubmit={e => { e.preventDefault(); if (clean) onSave(clean); }}>
        <label>Название
          <input type="text" maxLength={40} autoFocus={!topic} placeholder="Например, Купить" value={name} onChange={e => setName(e.target.value)} />
        </label>
        {topic && (
          <div className="td-move">
            <button type="button" disabled={isFirst} onClick={() => onMove('up')}><ArrowUp size={15} /> Выше</button>
            <button type="button" disabled={isLast} onClick={() => onMove('down')}><ArrowDown size={15} /> Ниже</button>
          </div>
        )}
        {confirm && (
          <p className="td-warn">
            {itemCount > 0
              ? `Удалится тема и ${itemCount} ${plural(itemCount, 'пункт', 'пункта', 'пунктов')} в ней. Нажмите корзину ещё раз.`
              : 'Нажмите корзину ещё раз, чтобы удалить тему.'}
          </p>
        )}
        <div className="form-actions">
          {topic && (
            <button type="button" className="delete" aria-label="Удалить тему" onClick={() => (confirm ? onDelete() : setConfirm(true))}>
              <Trash2 size={18} />
            </button>
          )}
          <button type="submit" className="primary" disabled={!clean}>{topic ? 'Сохранить' : 'Создать'}</button>
        </div>
      </form>
    </TxDialog>
  );
}

function ImportDialog({ todos, topics, onClose, onImport }: {
  todos: PlannerTodo[];
  topics: TodoTopicDto[];
  onClose: () => void;
  onImport: (topicId: string | null, newName: string) => Promise<void>;
}) {
  const [topicId, setTopicId] = useState<string | null>(topics[0]?.id ?? null);
  const [newName, setNewName] = useState(topics.length ? '' : 'Дела');
  const [writing, setWriting] = useState(topics.length === 0);
  const [busy, setBusy] = useState(false);
  const canGo = writing ? !!newName.trim() : !!topicId;
  return (
    <TxDialog title="Перенести из Планера" onClose={onClose}>
      <form className="planner-form" onSubmit={async e => {
        e.preventDefault();
        if (!canGo || busy) return;
        setBusy(true);
        await onImport(writing ? null : topicId, writing ? newName.trim() : '');
        setBusy(false);
      }}>
        <p>{todos.length} {plural(todos.length, 'дело', 'дела', 'дел')} без даты переедут в To-Do, из Планера они уйдут. Потом их можно разложить по темам.</p>
        <ul className="td-importlist">
          {todos.slice(0, 6).map(t => <li key={t.id}>{t.title}</li>)}
          {todos.length > 6 && <li className="is-more">и ещё {todos.length - 6}</li>}
        </ul>
        <span className="field-label">В тему</span>
        <div className="chips">
          {topics.map(t => (
            <button key={t.id} type="button" className={!writing && topicId === t.id ? 'is-on' : undefined}
              onClick={() => { setWriting(false); setTopicId(t.id); }}>{t.name}</button>
          ))}
          <button type="button" className={writing ? 'is-on' : undefined} onClick={() => setWriting(true)}>Новая тема…</button>
        </div>
        {writing && (
          <label>Название
            <input type="text" maxLength={40} value={newName} onChange={e => setNewName(e.target.value)} />
          </label>
        )}
        <button type="submit" className="primary" disabled={!canGo || busy}>{busy ? 'Переношу…' : `Перенести ${todos.length}`}</button>
      </form>
    </TxDialog>
  );
}
