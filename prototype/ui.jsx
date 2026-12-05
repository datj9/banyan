// ui.jsx — shared UI primitives for the HR portal
// Clean corporate aesthetic: navy/slate, cool neutrals, single accent teal.

const COLORS = {
  bg: '#F4F6F9',
  surface: '#FFFFFF',
  surfaceMuted: '#F9FAFC',
  ink: '#0B1A33',
  ink2: '#334055',
  ink3: '#667085',
  ink4: '#98A2B3',
  line: '#E6E9EF',
  lineSoft: '#EFF1F5',
  primary: '#0B1A33',
  primaryHover: '#12264B',
  accent: '#0E7C86', // teal
  accentSoft: '#E5F3F4',
  success: '#027A48',
  successSoft: '#E9F7EF',
  warn: '#B54708',
  warnSoft: '#FEF4E6',
  danger: '#B42318',
  dangerSoft: '#FDECEA',
};

function formatIDR(n) {
  return 'IDR ' + new Intl.NumberFormat('en-US').format(n);
}

function StatusBadge({ status, t }) {
  const map = {
    pending: { bg: COLORS.warnSoft, color: COLORS.warn, label: t('pending') },
    approved: { bg: COLORS.successSoft, color: COLORS.success, label: t('approved') },
    rejected: { bg: COLORS.dangerSoft, color: COLORS.danger, label: t('rejected') },
    draft: { bg: '#EFF1F5', color: COLORS.ink3, label: t('draft') },
  };
  const s = map[status] || map.pending;
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 4,
      padding: '2px 8px', borderRadius: 999,
      background: s.bg, color: s.color,
      fontSize: 11, fontWeight: 600, letterSpacing: 0.1,
      textTransform: 'uppercase',
    }}>
      <span style={{ width: 5, height: 5, borderRadius: 999, background: s.color }} />
      {s.label}
    </span>
  );
}

function Card({ children, style, onClick, padded = true }) {
  return (
    <div onClick={onClick} style={{
      background: COLORS.surface,
      border: `1px solid ${COLORS.line}`,
      borderRadius: 14,
      padding: padded ? 16 : 0,
      cursor: onClick ? 'pointer' : 'default',
      ...style,
    }}>{children}</div>
  );
}

function SectionTitle({ children, action, onAction }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'baseline', justifyContent: 'space-between',
      padding: '0 16px 8px', marginTop: 22,
    }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: COLORS.ink3, letterSpacing: 0.3, textTransform: 'uppercase' }}>{children}</div>
      {action && <button onClick={onAction} style={{
        fontSize: 13, color: COLORS.accent, fontWeight: 500, background: 'none', border: 0, cursor: 'pointer',
      }}>{action}</button>}
    </div>
  );
}

function Button({ children, onClick, variant = 'primary', style, disabled, icon }) {
  const styles = {
    primary: { background: COLORS.primary, color: '#fff', border: `1px solid ${COLORS.primary}` },
    secondary: { background: '#fff', color: COLORS.ink, border: `1px solid ${COLORS.line}` },
    accent: { background: COLORS.accent, color: '#fff', border: `1px solid ${COLORS.accent}` },
    ghost: { background: 'transparent', color: COLORS.ink2, border: `1px solid transparent` },
    danger: { background: '#fff', color: COLORS.danger, border: `1px solid ${COLORS.line}` },
  };
  return (
    <button onClick={onClick} disabled={disabled} style={{
      ...styles[variant],
      height: 48, padding: '0 18px', borderRadius: 12,
      fontSize: 15, fontWeight: 600, letterSpacing: -0.1,
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
      cursor: disabled ? 'not-allowed' : 'pointer',
      opacity: disabled ? 0.5 : 1,
      transition: 'transform .1s',
      ...style,
    }}>
      {icon}{children}
    </button>
  );
}

function Field({ label, children, hint, required }) {
  return (
    <div style={{ marginBottom: 14 }}>
      {label && (
        <div style={{
          fontSize: 12, fontWeight: 600, color: COLORS.ink2,
          marginBottom: 6, letterSpacing: 0.1, textTransform: 'uppercase',
        }}>{label}{required && <span style={{ color: COLORS.danger, marginLeft: 2 }}>*</span>}</div>
      )}
      {children}
      {hint && <div style={{ fontSize: 12, color: COLORS.ink4, marginTop: 4 }}>{hint}</div>}
    </div>
  );
}

function Input({ value, onChange, placeholder, type = 'text', prefix, suffix, style }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center',
      background: '#fff', border: `1px solid ${COLORS.line}`,
      borderRadius: 10, height: 48, paddingLeft: 12, paddingRight: 12,
      ...style,
    }}>
      {prefix && <div style={{ color: COLORS.ink3, marginRight: 8, fontSize: 14 }}>{prefix}</div>}
      <input
        type={type}
        value={value || ''}
        onChange={(e) => onChange && onChange(e.target.value)}
        placeholder={placeholder}
        style={{
          flex: 1, border: 0, outline: 'none', background: 'transparent',
          fontSize: 15, color: COLORS.ink, height: '100%',
          fontFamily: 'inherit',
        }}
      />
      {suffix && <div style={{ color: COLORS.ink3, marginLeft: 8, fontSize: 14 }}>{suffix}</div>}
    </div>
  );
}

function Select({ value, onChange, options, placeholder }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center',
      background: '#fff', border: `1px solid ${COLORS.line}`,
      borderRadius: 10, height: 48, padding: '0 12px',
      position: 'relative',
    }}>
      <select
        value={value || ''}
        onChange={(e) => onChange && onChange(e.target.value)}
        style={{
          flex: 1, border: 0, outline: 'none', background: 'transparent',
          fontSize: 15, color: value ? COLORS.ink : COLORS.ink4,
          fontFamily: 'inherit', appearance: 'none', WebkitAppearance: 'none',
        }}
      >
        {placeholder && <option value="">{placeholder}</option>}
        {options.map((o) => (
          <option key={o.value || o} value={o.value || o}>{o.label || o}</option>
        ))}
      </select>
      <IconChevronDown size={18} color={COLORS.ink3} />
    </div>
  );
}

function Textarea({ value, onChange, placeholder, rows = 3 }) {
  return (
    <textarea
      value={value || ''}
      onChange={(e) => onChange && onChange(e.target.value)}
      placeholder={placeholder}
      rows={rows}
      style={{
        width: '100%', padding: 12,
        background: '#fff', border: `1px solid ${COLORS.line}`,
        borderRadius: 10, fontSize: 15, color: COLORS.ink,
        fontFamily: 'inherit', outline: 'none', resize: 'none',
        boxSizing: 'border-box',
      }}
    />
  );
}

function Avatar({ initials, size = 36, color = COLORS.accent }) {
  return (
    <div style={{
      width: size, height: size, borderRadius: size / 2,
      background: COLORS.accentSoft, color,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontSize: size * 0.38, fontWeight: 600, letterSpacing: 0.2,
      flexShrink: 0,
    }}>{initials}</div>
  );
}

// Top app bar for sub-pages
function TopBar({ title, onBack, right }) {
  return (
    <div style={{
      height: 56, padding: '0 12px', display: 'flex', alignItems: 'center',
      borderBottom: `1px solid ${COLORS.lineSoft}`, background: '#fff',
      position: 'sticky', top: 0, zIndex: 20,
    }}>
      {onBack ? (
        <button onClick={onBack} style={{
          width: 36, height: 36, borderRadius: 10, background: 'transparent',
          border: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
        }}><IconChevronLeft size={22} color={COLORS.ink} /></button>
      ) : <div style={{ width: 36 }} />}
      <div style={{ flex: 1, textAlign: 'center', fontSize: 16, fontWeight: 600, color: COLORS.ink }}>{title}</div>
      <div style={{ width: 36, display: 'flex', justifyContent: 'flex-end' }}>{right}</div>
    </div>
  );
}

function TabBar({ tabs, active, onChange, t }) {
  return (
    <div style={{
      position: 'absolute', bottom: 0, left: 0, right: 0,
      background: 'rgba(255,255,255,0.96)',
      backdropFilter: 'saturate(180%) blur(12px)',
      WebkitBackdropFilter: 'saturate(180%) blur(12px)',
      borderTop: `1px solid ${COLORS.line}`,
      paddingBottom: 22, paddingTop: 8,
      display: 'flex', justifyContent: 'space-around',
      zIndex: 30,
    }}>
      {tabs.map((tab) => {
        const Ic = tab.icon;
        const on = tab.id === active;
        return (
          <button key={tab.id} onClick={() => onChange(tab.id)} style={{
            background: 'none', border: 0, cursor: 'pointer',
            display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3,
            padding: '6px 8px', minWidth: 60,
          }}>
            <Ic size={22} color={on ? COLORS.primary : COLORS.ink4} stroke={on ? 2 : 1.6} />
            <span style={{
              fontSize: 11, fontWeight: on ? 600 : 500,
              color: on ? COLORS.primary : COLORS.ink4,
            }}>{t(tab.label)}</span>
          </button>
        );
      })}
    </div>
  );
}

function FAB({ onClick, icon }) {
  return (
    <button onClick={onClick} style={{
      position: 'absolute', right: 18, bottom: 94,
      width: 56, height: 56, borderRadius: 28,
      background: COLORS.primary, color: '#fff',
      border: 0, cursor: 'pointer',
      boxShadow: '0 6px 16px rgba(11,26,51,0.28), 0 2px 4px rgba(11,26,51,0.12)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      zIndex: 25,
    }}>{icon || <IconPlus size={26} color="#fff" stroke={2.2} />}</button>
  );
}

// Category icon tile
function CategoryTile({ cat, t, onClick, selected }) {
  const Ic = CATEGORY_ICON[cat.icon] || IconDots;
  return (
    <button onClick={onClick} style={{
      border: `1px solid ${selected ? COLORS.primary : COLORS.line}`,
      background: selected ? '#F7F9FC' : '#fff',
      borderRadius: 14, padding: 12,
      display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8,
      cursor: 'pointer', textAlign: 'left',
      outline: 0,
    }}>
      <div style={{
        width: 36, height: 36, borderRadius: 10,
        background: selected ? COLORS.primary : COLORS.surfaceMuted,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
        <Ic size={20} color={selected ? '#fff' : COLORS.ink2} />
      </div>
      <div style={{ fontSize: 13, fontWeight: 600, color: COLORS.ink }}>{t(cat.key)}</div>
    </button>
  );
}

// ClaimRow: used in both card and table mode
function ClaimRow({ claim, t, onClick, mode = 'card' }) {
  const cat = CLAIM_CATEGORIES.find(c => c.id === claim.category) || CLAIM_CATEGORIES[0];
  const Ic = CATEGORY_ICON[cat.icon] || IconDots;
  if (mode === 'table') {
    return (
      <tr onClick={onClick} style={{ cursor: 'pointer', borderBottom: `1px solid ${COLORS.lineSoft}` }}>
        <td style={{ padding: '12px 10px', fontSize: 12, color: COLORS.ink3, fontFamily: 'ui-monospace, Menlo, monospace' }}>{claim.id}</td>
        <td style={{ padding: '12px 10px', fontSize: 13, color: COLORS.ink }}>{t(cat.key)}</td>
        <td style={{ padding: '12px 10px', fontSize: 13, color: COLORS.ink, fontWeight: 600, textAlign: 'right' }}>{formatIDR(claim.amount)}</td>
        <td style={{ padding: '12px 10px', textAlign: 'right' }}><StatusBadge status={claim.status} t={t} /></td>
      </tr>
    );
  }
  return (
    <div onClick={onClick} style={{
      display: 'flex', alignItems: 'center', gap: 12,
      padding: '14px 16px', background: '#fff',
      borderBottom: `1px solid ${COLORS.lineSoft}`, cursor: 'pointer',
    }}>
      <div style={{
        width: 40, height: 40, borderRadius: 10,
        background: COLORS.surfaceMuted,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}><Ic size={20} color={COLORS.ink2} /></div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: COLORS.ink, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t(cat.key)}</div>
          <div style={{ fontSize: 14, fontWeight: 700, color: COLORS.ink, flexShrink: 0 }}>{formatIDR(claim.amount)}</div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4, gap: 8 }}>
          <div style={{ fontSize: 12, color: COLORS.ink3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{claim.merchant} · {claim.date}</div>
          <StatusBadge status={claim.status} t={t} />
        </div>
      </div>
    </div>
  );
}

Object.assign(window, {
  COLORS, formatIDR, StatusBadge, Card, SectionTitle, Button, Field, Input, Select, Textarea,
  Avatar, TopBar, TabBar, FAB, CategoryTile, ClaimRow,
});
