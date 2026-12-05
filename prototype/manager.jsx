// manager.jsx — Manager-facing screens

function ManagerHome({ t, onNav }) {
  const reimb = APPROVAL_QUEUE.filter(a => a.type === 'reimbursement');
  const leave = APPROVAL_QUEUE.filter(a => a.type === 'leave');
  const travel = APPROVAL_QUEUE.filter(a => a.type === 'travel');

  return (
    <div style={{ paddingBottom: 100, background: COLORS.bg, minHeight: '100%' }}>
      <div style={{ padding: '16px 18px 18px', background: '#fff', borderBottom: `1px solid ${COLORS.lineSoft}` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Avatar initials="BM" size={44} color={COLORS.primary} />
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 13, color: COLORS.ink3 }}>Manager</div>
            <div style={{ fontSize: 18, fontWeight: 700, color: COLORS.ink }}>Sam Rivera</div>
          </div>
          <button style={{
            width: 40, height: 40, borderRadius: 12,
            background: '#fff', border: `1px solid ${COLORS.line}`,
            display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', position: 'relative',
          }}>
            <IconBell size={20} color={COLORS.ink2} />
            <span style={{ position: 'absolute', top: 8, right: 9, width: 7, height: 7, background: COLORS.danger, borderRadius: 999, border: '1.5px solid #fff' }} />
          </button>
        </div>
      </div>

      {/* big number */}
      <div style={{ padding: '18px 14px' }}>
        <div style={{
          background: COLORS.primary, color: '#fff',
          borderRadius: 16, padding: '20px 20px 22px',
        }}>
          <div style={{ fontSize: 12, fontWeight: 600, opacity: 0.7, letterSpacing: 0.4, textTransform: 'uppercase' }}>{t('awaitingApproval')}</div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 8 }}>
            <span style={{ fontSize: 44, fontWeight: 700, letterSpacing: -1 }}>{APPROVAL_QUEUE.length}</span>
            <span style={{ fontSize: 14, opacity: 0.7 }}>requests</span>
          </div>
          <div style={{ display: 'flex', gap: 20, marginTop: 16 }}>
            <InlineStat label={t('reimbursement')} value={reimb.length} dark />
            <InlineStat label={t('leave')} value={leave.length} dark />
            <InlineStat label={t('travel')} value={travel.length} dark />
          </div>
        </div>
      </div>

      <SectionTitle>{t('awaitingApproval')}</SectionTitle>
      <div style={{ margin: '0 14px', background: '#fff', border: `1px solid ${COLORS.line}`, borderRadius: 14, overflow: 'hidden' }}>
        {APPROVAL_QUEUE.slice(0, 5).map((a, i) => (
          <ApprovalRow key={a.id} item={a} t={t} onClick={() => onNav('approval-detail', a)}
            last={i === Math.min(4, APPROVAL_QUEUE.length - 1)} />
        ))}
      </div>

      <SectionTitle>{t('team')}</SectionTitle>
      <div style={{ margin: '0 14px', background: '#fff', border: `1px solid ${COLORS.line}`, borderRadius: 14, overflow: 'hidden' }}>
        {TEAM_MEMBERS.slice(0, 4).map((m, i) => (
          <TeamRow key={m.name} member={m} last={i === 3} />
        ))}
      </div>
    </div>
  );
}

function InlineStat({ label, value, dark }) {
  return (
    <div>
      <div style={{ fontSize: 20, fontWeight: 700, color: dark ? '#fff' : COLORS.ink }}>{value}</div>
      <div style={{ fontSize: 11, color: dark ? 'rgba(255,255,255,0.6)' : COLORS.ink3, letterSpacing: 0.2 }}>{label}</div>
    </div>
  );
}

function ApprovalRow({ item, t, onClick, last }) {
  const typeIcon = { reimbursement: IconReceipt, leave: IconCalendar, travel: IconPlane }[item.type];
  const Ic = typeIcon;
  return (
    <div onClick={onClick} style={{
      display: 'flex', gap: 12, padding: '14px 16px', cursor: 'pointer',
      borderBottom: last ? 'none' : `1px solid ${COLORS.lineSoft}`,
    }}>
      <div style={{
        width: 40, height: 40, borderRadius: 10,
        background: COLORS.surfaceMuted,
        display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
      }}><Ic size={20} color={COLORS.ink2} /></div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ fontSize: 14, fontWeight: 600, color: COLORS.ink, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.employee}</div>
          <div style={{ fontSize: 14, fontWeight: 700, color: COLORS.ink, flexShrink: 0 }}>
            {item.amount ? formatIDR(item.amount) : `${item.days} ${t('days')}`}
          </div>
        </div>
        <div style={{ fontSize: 12, color: COLORS.ink3, marginTop: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.desc}</div>
        <div style={{ fontSize: 11, color: COLORS.ink4, marginTop: 4, display: 'flex', gap: 8 }}>
          <span style={{ fontFamily: 'ui-monospace, Menlo, monospace' }}>{item.id}</span>
          <span>·</span><span>{item.date}</span>
        </div>
      </div>
    </div>
  );
}

function TeamRow({ member, last }) {
  const dot = { working: COLORS.success, leave: COLORS.warn, travel: COLORS.accent }[member.status];
  const statusLabel = { working: 'Working', leave: 'On leave', travel: 'Travel' }[member.status];
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 12,
      padding: '12px 16px', borderBottom: last ? 'none' : `1px solid ${COLORS.lineSoft}`,
    }}>
      <Avatar initials={member.avatar} size={36} />
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: COLORS.ink }}>{member.name}</div>
        <div style={{ fontSize: 12, color: COLORS.ink3 }}>{member.role}</div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span style={{ width: 6, height: 6, borderRadius: 6, background: dot }} />
        <span style={{ fontSize: 12, color: COLORS.ink3 }}>{statusLabel}</span>
      </div>
    </div>
  );
}

function ApprovalInbox({ t, onNav, viewMode }) {
  const [filter, setFilter] = React.useState('all');
  const filtered = filter === 'all' ? APPROVAL_QUEUE : APPROVAL_QUEUE.filter(a => a.type === filter);

  const filters = [
    { id: 'all', label: t('all'), count: APPROVAL_QUEUE.length },
    { id: 'reimbursement', label: t('reimbursement'), count: APPROVAL_QUEUE.filter(a => a.type === 'reimbursement').length },
    { id: 'leave', label: t('leave'), count: APPROVAL_QUEUE.filter(a => a.type === 'leave').length },
    { id: 'travel', label: t('travel'), count: APPROVAL_QUEUE.filter(a => a.type === 'travel').length },
  ];

  return (
    <div style={{ paddingBottom: 100, background: COLORS.bg, minHeight: '100%' }}>
      <TopBar title={t('approvals')} onBack={() => onNav('home')} />
      <div style={{ display: 'flex', gap: 8, padding: '14px 14px 8px', overflowX: 'auto' }}>
        {filters.map(f => (
          <button key={f.id} onClick={() => setFilter(f.id)} style={{
            padding: '7px 14px', borderRadius: 999, display: 'inline-flex', alignItems: 'center', gap: 6,
            background: filter === f.id ? COLORS.primary : '#fff',
            color: filter === f.id ? '#fff' : COLORS.ink2,
            border: `1px solid ${filter === f.id ? COLORS.primary : COLORS.line}`,
            fontSize: 13, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap',
          }}>{f.label} <span style={{ opacity: 0.65 }}>{f.count}</span></button>
        ))}
      </div>

      {viewMode === 'table' ? (
        <div style={{ margin: '6px 14px', background: '#fff', border: `1px solid ${COLORS.line}`, borderRadius: 14, overflow: 'hidden' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ background: COLORS.surfaceMuted }}>
                <th style={thCss}>Employee</th>
                <th style={thCss}>Type</th>
                <th style={{ ...thCss, textAlign: 'right' }}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(a => (
                <tr key={a.id} onClick={() => onNav('approval-detail', a)} style={{ cursor: 'pointer', borderBottom: `1px solid ${COLORS.lineSoft}` }}>
                  <td style={{ padding: '12px 10px', fontSize: 13, color: COLORS.ink }}>{a.employee}</td>
                  <td style={{ padding: '12px 10px', fontSize: 12, color: COLORS.ink3, textTransform: 'capitalize' }}>{a.type}</td>
                  <td style={{ padding: '12px 10px', fontSize: 13, fontWeight: 600, color: COLORS.ink, textAlign: 'right' }}>
                    {a.amount ? formatIDR(a.amount) : `${a.days} ${t('days')}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div style={{ margin: '6px 14px', background: '#fff', border: `1px solid ${COLORS.line}`, borderRadius: 14, overflow: 'hidden' }}>
          {filtered.map((a, i) => (
            <ApprovalRow key={a.id} item={a} t={t} onClick={() => onNav('approval-detail', a)}
              last={i === filtered.length - 1} />
          ))}
        </div>
      )}
    </div>
  );
}

const thCss = { padding: '10px', textAlign: 'left', fontSize: 11, color: COLORS.ink3, fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.3 };

function ApprovalDetail({ item, t, onNav }) {
  const [comment, setComment] = React.useState('');
  const [decided, setDecided] = React.useState(null);

  if (decided) {
    return (
      <div style={{ background: '#fff', minHeight: '100%', display: 'flex', flexDirection: 'column' }}>
        <TopBar title="" onBack={() => onNav('approvals')} />
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 24, textAlign: 'center' }}>
          <div style={{
            width: 72, height: 72, borderRadius: 36,
            background: decided === 'approve' ? COLORS.successSoft : COLORS.dangerSoft,
            display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 16,
          }}>
            {decided === 'approve'
              ? <IconCheck size={36} color={COLORS.success} stroke={2.4} />
              : <IconX size={36} color={COLORS.danger} stroke={2.4} />}
          </div>
          <div style={{ fontSize: 22, fontWeight: 700, color: COLORS.ink, marginBottom: 6 }}>
            {decided === 'approve' ? t('approved') : t('rejected')}
          </div>
          <div style={{ fontSize: 14, color: COLORS.ink3, marginBottom: 28, maxWidth: 280 }}>
            {item.employee} has been notified.
          </div>
          <Button onClick={() => onNav('approvals')} style={{ minWidth: 200 }}>Back to inbox</Button>
        </div>
      </div>
    );
  }

  const typeLabel = { reimbursement: t('reimbursement'), leave: t('leave'), travel: t('travel') }[item.type];

  return (
    <div style={{ background: COLORS.bg, minHeight: '100%', display: 'flex', flexDirection: 'column' }}>
      <TopBar title={item.id} onBack={() => onNav('approvals')} />
      <div style={{ flex: 1, overflow: 'auto' }}>
        <div style={{ padding: '18px 16px', background: '#fff', borderBottom: `1px solid ${COLORS.lineSoft}` }}>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <Avatar initials={item.employee.split(' ').map(n => n[0]).slice(0, 2).join('')} size={52} />
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 17, fontWeight: 700, color: COLORS.ink }}>{item.employee}</div>
              <div style={{ fontSize: 13, color: COLORS.ink3 }}>{item.role}</div>
            </div>
          </div>
          <div style={{ marginTop: 16 }}>
            <div style={{ fontSize: 12, color: COLORS.ink3, textTransform: 'uppercase', letterSpacing: 0.3, fontWeight: 600 }}>{typeLabel}</div>
            <div style={{ fontSize: 32, fontWeight: 700, color: COLORS.ink, letterSpacing: -0.8, marginTop: 4 }}>
              {item.amount ? formatIDR(item.amount) : `${item.days} ${t('days')}`}
            </div>
          </div>
        </div>

        <div style={{ padding: '16px 14px' }}>
          <Card>
            <Row label={t('description')} value={item.desc} />
            <Row label={t('date')} value={item.date} last />
          </Card>

          <div style={{ marginTop: 16 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: COLORS.ink3, textTransform: 'uppercase', letterSpacing: 0.3, marginBottom: 8, padding: '0 4px' }}>Approval chain</div>
            <Card>
              <Timeline steps={[
                { label: 'Submitted', by: item.employee, done: true, time: item.date },
                { label: item.type === 'travel' ? 'Direct manager' : 'HR review', by: 'Sam Rivera (you)', done: false, time: 'Awaiting' },
                ...(item.type === 'travel' ? [
                  { label: 'HR Manager', by: 'HR team', done: false, time: '—' },
                  { label: 'Director', by: 'Ilya Kravtsov', done: false, time: '—' },
                ] : item.type === 'reimbursement' ? [
                  { label: 'Director', by: 'Ilya Kravtsov', done: false, time: '—' },
                ] : []),
              ]} />
            </Card>
          </div>

          <div style={{ marginTop: 16 }}>
            <Field label={t('comment')}>
              <Textarea value={comment} onChange={setComment} placeholder="Optional note for the employee" />
            </Field>
          </div>
        </div>
      </div>

      <div style={{ padding: 14, background: '#fff', borderTop: `1px solid ${COLORS.lineSoft}`, display: 'flex', gap: 10 }}>
        <Button variant="danger" onClick={() => setDecided('reject')} style={{ flex: 1 }}
          icon={<IconX size={18} color={COLORS.danger} />}>{t('reject')}</Button>
        <Button onClick={() => setDecided('approve')} style={{ flex: 2 }}
          icon={<IconCheck size={18} color="#fff" />}>{t('approve')}</Button>
      </div>
    </div>
  );
}

function TeamPage({ t, onNav }) {
  return (
    <div style={{ paddingBottom: 100, background: COLORS.bg, minHeight: '100%' }}>
      <TopBar title={t('team')} onBack={() => onNav('home')} />
      <div style={{ padding: 14 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, marginBottom: 16 }}>
          <MiniStat label="Total" value={TEAM_MEMBERS.length} />
          <MiniStat label="Working" value={TEAM_MEMBERS.filter(m => m.status === 'working').length} color={COLORS.success} />
          <MiniStat label="Away" value={TEAM_MEMBERS.filter(m => m.status !== 'working').length} color={COLORS.warn} />
        </div>
        <div style={{ background: '#fff', border: `1px solid ${COLORS.line}`, borderRadius: 14, overflow: 'hidden' }}>
          {TEAM_MEMBERS.map((m, i) => (
            <TeamRow key={m.name} member={m} last={i === TEAM_MEMBERS.length - 1} />
          ))}
        </div>
      </div>
    </div>
  );
}

function MiniStat({ label, value, color }) {
  return (
    <div style={{
      background: '#fff', border: `1px solid ${COLORS.line}`, borderRadius: 12,
      padding: 12, textAlign: 'center',
    }}>
      <div style={{ fontSize: 22, fontWeight: 700, color: color || COLORS.ink, letterSpacing: -0.4 }}>{value}</div>
      <div style={{ fontSize: 11, color: COLORS.ink3, marginTop: 2, fontWeight: 500 }}>{label}</div>
    </div>
  );
}

Object.assign(window, { ManagerHome, ApprovalInbox, ApprovalDetail, TeamPage });
