import { useCallback, useEffect, useState } from 'react';
import { useCommand, useHashRoute, useReset, useTweak, reportState } from './flowstage.js';

const make = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, name: `Item ${i + 1}`, meta: `${(i + 1) * 3} min ago` }));

export default function App() {
  const count = Number(useTweak('items', '3'));
  const [items, setItems] = useState(() => make(count));
  useEffect(() => setItems(make(count)), [count]);
  const [route, id] = useHashRoute();

  useCommand('addItem', useCallback(() => setItems((l) => [...l, { id: l.length + 1, name: `Item ${l.length + 1}`, meta: 'just now' }]), []));
  useReset(useCallback(() => { setItems(make(count)); location.hash = '#/home'; }, [count]));
  useEffect(() => { reportState(route || 'home'); }, [route]);

  if (route === 'detail') {
    const it = items.find((x) => String(x.id) === id) || { name: `Item ${id}`, meta: '' };
    return (
      <div className="screen">
        {/* data-fs names are what flows and canvas arrows point at */}
        <button data-fs="back" onClick={() => (location.hash = '#/home')}>‹ Back</button>
        <h1>{it.name}</h1>
        <p>{it.meta}</p>
      </div>
    );
  }
  return (
    <div className="screen">
      <h1>__NAME__</h1>
      {items.length ? (
        <ul>
          {items.map((it) => (
            <li key={it.id} data-fs={`row-${it.id}`} onClick={() => (location.hash = `#/detail/${it.id}`)}>
              <b>{it.name}</b><span>{it.meta}</span>
            </li>
          ))}
        </ul>
      ) : <p className="empty">Nothing here yet.</p>}
    </div>
  );
}
