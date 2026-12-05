// admin.jsx — HR Admin-facing screens

function AdminHome({ t, onNav }) {
  return (
    <div style={{ paddingBottom: 100, background: COLORS.bg, minHeight: '100%' }}>
      <div style={{ padding: '16px 18px 18px', background: '#fff', borderBottom: `1px solid ${COLORS.lineSoft}` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Avatar initials="ZI" size={44} color={COLORS.primary} />
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 13, color: COLORS.ink3 }}>HR Admin</div>
            <div style={{ fontSize: 18, fontWeight: 700, color: COLORS.ink }}>Alex Morgan</div>
          </div>
          <button style={{
            width: 40, height: 40, borderRadius: 12,
            background: '#fff', border: `1px solid ${COLORS.line}`,
            display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
          }}>
            <IconSearch size={20} color={COLORS.ink2} />
          </button>
        </div>
      </div>

      <SectionTitle>{t('overview')}</SectionTitle>
      <div style={{ padding: '0 14px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <BigStat label={t('headcount')} value={ADMIN_STATS.headcount} sub="+2 this month" />
        <BigStat label={t('onLeaveToday')} value={ADMIN_STATS.onLeaveToday} sub="6% of team" />
        <BigStat label={t('pendingClaims')} value={ADMIN_STATS.pendingClaims} sub={`IDR 12.4M pending`} accent />
        <BigStat label="Pending leave" value={ADMIN_STATS.pendingLeave} sub="3 urgent" accent />
      </div>

      {/* Payroll run */}
      <SectionTitle>{t('payrollRun')}</SectionTitle>
      <div style={{ padding: '0 14px' }}>
        <div style={{
          background: '#fff', border: `1px solid ${COLORS.line}`,
          borderRadius: 14, padding: 16,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
            <div style={{
              width: 44, height: 44, borderRadius: 12,
              background: COLORS.accentSoft,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}><IconWallet size={22} color={COLORS.accent} /></div>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 15, fontWeight: 600, color: COLORS.ink }}>April 2026 run</div>
              <div style={{ fontSize: 12, color: COLORS.ink3 }}>Closes {ADMIN_STATS.payrollNext} · 104 employees</div>
            </div>
            <StatusBadge status="approved" t={(k) => k === 'approved' ? 'Ready' : k} />
          </div>

          <div style={{
            height: 6, background: COLORS.lineSoft, borderRadius: 6, overflow: 'hidden', marginBottom: 10,
          }}>
            <div style={{ width: '78%', height: '100%', background: COLORS.accent }} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: COLORS.ink3 }}>
            <span>81 / 104 reviewed</span>
            <span>7 days to lock</span>
          </div>

          <Button variant="secondary" onClick={() => {}} style={{ width: '100%', marginTop: 14 }}>
            Review payroll run
          </Button>
        </div>
      </div>

      {/* Recent submissions */}
      <SectionTitle action={t('seeAll')} onAction={() => onNav('admin-claims')}>{t('pendingClaims')}</SectionTitle>
      <div style={{ margin: '0 14px', background: '#fff', border: `1px solid ${COLORS.line}`, borderRadius: 14, overflow: 'hidden' }}>
        {APPROVAL_QUEUE.filter(a => a.type === 'reimbursement').slice(0, 3).map((a, i, arr) => (
          <ApprovalRow key={a.id} item={a} t={t} onClick={() => onNav('approval-detail', a)}
            last={i === arr.length - 1} />
        ))}
      </div>

      <SectionTitle>Shortcuts</SectionTitle>
      <div style={{ margin: '0 14px' }}>
        <div style={{ background: '#fff', border: `1px solid ${COLORS.line}`, borderRadius: 14, overflow: 'hidden' }}>
          {[
            { icon: IconUsers, label: 'Employee directory', sub: `${ADMIN_STATS.headcount} active` },
            { icon: IconCalendar, label: 'Holiday calendar 2026', sub: '16 national holidays' },
            { icon: IconFile, label: 'Generate 1721-A1', sub: 'Annual tax forms' },
            { icon: IconSettings, label: 'Cost centers & policies', sub: '8 cost centers' },
          ].map((s, i, arr) => {
            const Ic = s.icon;
            return (
              <div key={s.label} style={{
                display: 'flex', alignItems: 'center', gap: 12,
                padding: '14px 16px', cursor: 'pointer',
                borderBottom: i < arr.length - 1 ? `1px solid ${COLORS.lineSoft}` : 'none',
              }}>
                <div style={{ width: 36, height: 36, borderRadius: 10, background: COLORS.surfaceMuted, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Ic size={18} color={COLORS.ink2} />
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 14, fontWeight: 600, color: COLORS.ink }}>{s.label}</div>
                  <div style={{ fontSize: 12, color: COLORS.ink3, marginTop: 1 }}>{s.sub}</div>
                </div>
                <IconChevron size={16} color={COLORS.ink4} />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function BigStat({ label, value, sub, accent }) {
  return (
    <div style={{
      background: '#fff', border: `1px solid ${COLORS.line}`,
      borderRadius: 14, padding: 14,
    }}>
      <div style={{ fontSize: 11, fontWeight: 600, color: COLORS.ink3, letterSpacing: 0.3, textTransform: 'uppercase' }}>{label}</div>
      <div style={{ fontSize: 28, fontWeight: 700, color: accent ? COLORS.accent : COLORS.ink, marginTop: 6, letterSpacing: -0.5 }}>{value}</div>
      <div style={{ fontSize: 12, color: COLORS.ink3, marginTop: 2 }}>{sub}</div>
    </div>
  );
}

function AdminClaims({ t, onNav, viewMode }) {
  return (
    <div style={{ paddingBottom: 100, background: COLORS.bg, minHeight: '100%' }}>
      <TopBar title={t('pendingClaims')} onBack={() => onNav('home')} />
      <div style={{ padding: 14 }}>
        {viewMode === 'table' ? (
          <div style={{ background: '#fff', border: `1px solid ${COLORS.line}`, borderRadius: 14, overflow: 'hidden' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ background: COLORS.surfaceMuted }}>
                  <th style={thCss}>ID</th>
                  <th style={thCss}>Employee</th>
                  <th style={{ ...thCss, textAlign: 'right' }}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {APPROVAL_QUEUE.filter(a => a.type === 'reimbursement').map(a => (
                  <tr key={a.id} onClick={() => onNav('approval-detail', a)} style={{ cursor: 'pointer', borderBottom: `1px solid ${COLORS.lineSoft}` }}>
                    <td style={{ padding: '12px 10px', fontSize: 11, color: COLORS.ink3, fontFamily: 'ui-monospace, Menlo, monospace' }}>{a.id}</td>
                    <td style={{ padding: '12px 10px', fontSize: 13, color: COLORS.ink }}>{a.employee}</td>
                    <td style={{ padding: '12px 10px', fontSize: 13, fontWeight: 600, color: COLORS.ink, textAlign: 'right' }}>{formatIDR(a.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div style={{ background: '#fff', border: `1px solid ${COLORS.line}`, borderRadius: 14, overflow: 'hidden' }}>
            {APPROVAL_QUEUE.filter(a => a.type === 'reimbursement').map((a, i, arr) => (
              <ApprovalRow key={a.id} item={a} t={t} onClick={() => onNav('approval-detail', a)} last={i === arr.length - 1} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

Object.assign(window, { AdminHome, AdminClaims });
