import React, { useEffect, useRef, useState } from 'react';
import { groupWorkspaceNavigation } from './navigationModel.js';

const SIDEBAR_PREF = 'timefit-v10/sidebar';
const NARROW = '(max-width: 760px)';

function WorkspaceNav({ mode, items, groups, active, onNavigate, subsections = {}, activeSubsection, onSelectSubsection }) {
  const { home, sections } = mode === 'manager' ? groupWorkspaceNavigation(items, groups) : { home: items, sections: [] };
  const renderSections = (items, page) => items.map(([subId, title, nested]) => {
    const exact = activeSubsection === subId;
    const branch = nested?.some(([id]) => id === activeSubsection);
    return <div key={subId} className="workspace-subnav-item">
      <button type="button" aria-current={exact ? 'location' : undefined} className={branch ? 'workspace-subnav-branch' : undefined}
        onClick={() => onSelectSubsection?.(page, subId)}>{title}</button>
      {!!nested?.length && (exact || branch) && <div className="workspace-subnav workspace-subnav-inner" role="group" aria-label={title + ' 하위 메뉴'}>
        {renderSections(nested, page)}
      </div>}
    </div>;
  });
  const renderButton = ([id, label, icon]) => {
    const current = active === id;
    const children = current ? subsections[id] : null;
    return <div key={id} className="workspace-nav-item">
      <button type="button" className={current ? 'active' : ''}
        aria-current={current && !children?.length ? 'page' : undefined}
        aria-expanded={subsections[id]?.length ? current : undefined}
        aria-label={label} title={label} onClick={() => onNavigate(id)}>
        <i aria-hidden="true">{icon}</i><span>{label}</span>
      </button>
      {!!children?.length && <div className="workspace-subnav" role="group" aria-label={label + ' 하위 메뉴'}>
        {renderSections(children, id)}
      </div>}
    </div>;
  };
  return <nav aria-label={mode === 'manager' ? '관리 메뉴' : '직원 메뉴'} className={mode === 'manager' ? 'manager-sidebar-nav' : ''}>
    {home.map(renderButton)}
    {sections.map(({ id, label, links }) => (
      <div className="manager-sidebar-section" key={id}>
        <span className="manager-sidebar-heading">{label}</span>
        {links.map(renderButton)}
      </div>
    ))}
  </nav>;
}

function WorkspaceSidebar({ mode, enabled, organizationName, identity, ...nav }) {
  return <aside className="sidebar" id="workspace-sidebar">
    <div className="brand"><span aria-hidden="true">✓</span><b>{enabled ? "TimeFit" : "timefit"}</b></div>
    {!enabled && <WorkspaceNav mode={mode} {...nav} />}
    <div className="store">
      <small>현재 {mode === 'manager' ? '사업장' : '계정'}</small>
      <b>{organizationName}</b><span>{identity}</span>
    </div>
    {enabled && <WorkspaceNav mode={mode} {...nav} />}
  </aside>;
}

export function WorkspaceShell({ mode, renewalEnabled = false, header, nav, children }) {
  const enabled = renewalEnabled && mode === 'manager';
  const [compact, setCompact] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawer = useRef(null);
  const opener = useRef(null);
  const closer = useRef(null);

  useEffect(() => {
    if (!enabled) return;
    try { setCompact(localStorage.getItem(SIDEBAR_PREF) === 'collapsed'); } catch {}
    const media = window.matchMedia(NARROW);
    const sync = () => {
      setNarrow(media.matches);
      if (!media.matches && drawer.current?.open) drawer.current.close();
    };
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) setDrawerOpen(false);
  }, [enabled]);

  const toggle = () => {
    if (narrow) {
      if (!drawer.current?.open) {
        drawer.current.showModal();
        setDrawerOpen(true);
        closer.current?.focus();
      }
      return;
    }
    const next = !compact;
    setCompact(next);
    try { localStorage.setItem(SIDEBAR_PREF, next ? 'collapsed' : 'expanded'); } catch {}
  };
  const toggleLabel = narrow ? '관리 메뉴 열기' : compact ? '사이드바 펼치기' : '사이드바 접기';

  return <div className={['app', mode, enabled && 'workspace-v10', enabled && 'workspace-place', enabled && compact && 'workspace-v10-compact'].filter(Boolean).join(' ')}>
    <WorkspaceSidebar mode={mode} enabled={enabled} {...nav} subsections={enabled ? nav.subsections : {}} />
    <main>
      {header(enabled ? (
        <button className="workspace-v10-toggle" type="button" ref={opener}
          aria-label={toggleLabel} title={toggleLabel} onClick={toggle}
          aria-controls={narrow ? 'workspace-drawer' : 'workspace-sidebar'}
          aria-expanded={narrow ? drawerOpen : !compact}
          aria-haspopup={narrow ? 'dialog' : undefined}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
            <rect x="3" y="5" width="18" height="14" rx="3" /><path d="M9 5v14" />
          </svg>
        </button>
      ) : null)}
      {children.main}
    </main>
    {children.overlays}
    {enabled && (
      <dialog id="workspace-drawer" ref={drawer} aria-labelledby="workspace-drawer-title"
        onClose={() => { setDrawerOpen(false); opener.current?.focus({ preventScroll: true }); }}>
        <div className="workspace-drawer-head">
          <h2 id="workspace-drawer-title">관리 메뉴</h2>
          <button type="button" aria-label="관리 메뉴 닫기" ref={closer} onClick={() => drawer.current.close()}>×</button>
        </div>
        <WorkspaceNav mode={mode} {...nav}
          onNavigate={(id) => {
            if (nav.subsections?.[id]?.length) {
              nav.onNavigate(id);
              requestAnimationFrame(() => drawer.current?.querySelector('.workspace-subnav button[aria-current], .workspace-subnav button')?.focus());
              return;
            }
            drawer.current.close();
            nav.onNavigate(id);
          }}
          onSelectSubsection={(id, subId) => { drawer.current.close(); nav.onSelectSubsection(id, subId); }} />
      </dialog>
    )}
  </div>;
}
