import React, { useEffect, useMemo, useState } from 'react';
import { stamparSupabase, STAMPAR_PUBLIC_BASE_URL } from '../../lib/stamparSupabase.js';
import { supabase as queselloSupabase } from '../../lib/supabase.js';
import { buildStampQrPayload, downloadStampQrSvg } from '../../lib/stamparQr.js';
import {
  adminDeleteStamp,
  adminReassignStamp,
  adminUnlinkStamp,
  assignNextVirginTokenToOrder,
} from '../../lib/stamparAssignment.js';

// Alfabeto alfanumérico de 5 caracteres sin caracteres ambiguos (0, O, 1, l, I)
const TOKEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TOKEN_LENGTH = 5;

function generateShortToken() {
  let token = '';
  for (let i = 0; i < TOKEN_LENGTH; i += 1) {
    token += TOKEN_ALPHABET.charAt(
      Math.floor(Math.random() * TOKEN_ALPHABET.length)
    );
  }
  return token;
}

export default function StampQrManager() {
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [stamps, setStamps] = useState([]);
  const [profilesById, setProfilesById] = useState({});
  const [recentOrders, setRecentOrders] = useState([]);
  const [selectedOrderRef, setSelectedOrderRef] = useState('');
  const [manualOrderRef, setManualOrderRef] = useState('');
  const [manualCustomerName, setManualCustomerName] = useState('');
  const [batchCount, setBatchCount] = useState(10);
  const [filterStatus, setFilterStatus] = useState('all'); // 'all' | 'free' | 'assigned' | 'active'
  const [searchQuery, setSearchQuery] = useState('');
  const [feedback, setFeedback] = useState(null);
  const [busyToken, setBusyToken] = useState('');
  const [reassignTarget, setReassignTarget] = useState(null);
  const [reassignProfileId, setReassignProfileId] = useState('');

  const showMessage = (text, type = 'success') => {
    setFeedback({ text, type });
    setTimeout(() => setFeedback(null), 4500);
  };

  const loadData = async () => {
    setLoading(true);
    try {
      const [stampsRes, profilesRes, ordersRes] = await Promise.all([
        stamparSupabase
          .from('stamps')
          .select('*')
          .order('token', { ascending: true }),
        stamparSupabase
          .from('profiles')
          .select('id, slug, nombre'),
        queselloSupabase
          .from('presupuestos')
          .select('id, numero, cliente, estado')
          .eq('franquicia_id', 1)
          .order('id', { ascending: false })
          .limit(30),
      ]);

      if (stampsRes.error) {
        showMessage(`Error al cargar sellos: ${stampsRes.error.message}`, 'error');
      } else {
        setStamps(stampsRes.data || []);
      }

      if (!profilesRes.error && Array.isArray(profilesRes.data)) {
        const map = {};
        profilesRes.data.forEach((p) => {
          map[p.id] = p;
        });
        setProfilesById(map);
      }

      if (!ordersRes.error && Array.isArray(ordersRes.data)) {
        setRecentOrders(ordersRes.data);
      }
    } catch (err) {
      showMessage(err?.message || 'Error al conectar con stamp.ar', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleCreateBatch = async (e) => {
    e.preventDefault();
    if (creating) return;

    const count = Math.max(1, Math.min(100, Number(batchCount) || 5));
    const adminSecret = import.meta.env.PUBLIC_STAMPAR_ADMIN_SECRET;

    if (!adminSecret) {
      showMessage(
        'Falta configurar PUBLIC_STAMPAR_ADMIN_SECRET en .env para crear lotes.',
        'error'
      );
      return;
    }

    setCreating(true);
    try {
      const existingSet = new Set(stamps.map((s) => String(s.token).toUpperCase()));
      const tokens = [];
      for (let i = 0; i < count; i += 1) {
        let token = generateShortToken();
        while (existingSet.has(token)) {
          token = generateShortToken();
        }
        existingSet.add(token);
        tokens.push(token);
      }

      const { error } = await stamparSupabase.rpc('create_stamp_batch', {
        admin_secret: adminSecret,
        tokens,
      });

      if (error) {
        showMessage(`Error al crear lote: ${error.message}`, 'error');
      } else {
        showMessage(`Se crearon ${tokens.length} sellos vírgenes nuevos.`);
        await loadData();
      }
    } catch (err) {
      showMessage(err?.message || 'Error inesperado al crear lote.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleAssignToOrder = async (e) => {
    e.preventDefault();
    if (assigning) return;

    const chosenOrder = recentOrders.find(
      (o) => String(o.numero || o.id) === String(selectedOrderRef)
    );
    const orderRef = (manualOrderRef || selectedOrderRef || '').trim();
    const customerName = (
      manualCustomerName ||
      chosenOrder?.cliente ||
      ''
    ).trim();

    if (!orderRef) {
      showMessage('Seleccioná un presupuesto o ingresá un número de pedido.', 'error');
      return;
    }

    setAssigning(true);
    try {
      const { stamp, alreadyAssigned } = await assignNextVirginTokenToOrder({
        orderRef,
        customerName,
      });
      showMessage(
        alreadyAssigned
          ? `El Presupuesto #${orderRef} ya tenía asignado el token #${stamp.token}.`
          : `Token #${stamp.token} asignado al Presupuesto #${orderRef} (Sin activar).`
      );
      setManualOrderRef('');
      setManualCustomerName('');
      setSelectedOrderRef('');
      await loadData();
    } catch (err) {
      showMessage(err?.message || 'No se pudo asignar el token.', 'error');
    } finally {
      setAssigning(false);
    }
  };

  const handleUnlinkStamp = async (stamp) => {
    const isActive = stamp.status === 'active' || stamp.status === 'claimed';
    const confirmMsg = isActive
      ? `¿Desvincular el sello #${stamp.token} de su perfil actual y devolverlo a VIRGEN LIBRE?`
      : `¿Desvincular el sello #${stamp.token} del Presupuesto #${stamp.order_ref} y devolverlo a VIRGEN LIBRE?`;

    if (!window.confirm(confirmMsg)) return;

    setBusyToken(stamp.token);
    try {
      const updated = await adminUnlinkStamp(stamp.token);
      setStamps((prev) =>
        prev.map((item) =>
          item.token === stamp.token
            ? updated || {
                ...item,
                status: 'unclaimed',
                profile_id: null,
                order_ref: null,
                customer_name: null,
                activated_at: null,
              }
            : item
        )
      );
      showMessage(`Sello #${stamp.token} desvinculado y devuelto a VIRGEN LIBRE.`);
    } catch (err) {
      showMessage(err?.message || 'No se pudo desvincular el sello.', 'error');
    } finally {
      setBusyToken('');
    }
  };

  const openReassignModal = (stamp) => {
    setReassignTarget(stamp);
    setReassignProfileId(stamp.profile_id || '');
  };

  const handleConfirmReassign = async (e) => {
    e.preventDefault();
    if (!reassignTarget) return;
    if (!reassignProfileId) {
      showMessage('Seleccioná un perfil para reasignar el sello.', 'error');
      return;
    }

    const token = reassignTarget.token;
    setBusyToken(token);
    try {
      const updated = await adminReassignStamp(token, reassignProfileId);
      const chosenProfile = profilesById[reassignProfileId];
      setStamps((prev) =>
        prev.map((item) =>
          item.token === token
            ? updated || {
                ...item,
                status: 'active',
                profile_id: reassignProfileId,
              }
            : item
        )
      );
      setReassignTarget(null);
      setReassignProfileId('');
      showMessage(
        chosenProfile?.slug
          ? `Sello #${token} reasignado a @${chosenProfile.slug}.`
          : `Sello #${token} reasignado correctamente.`
      );
    } catch (err) {
      showMessage(err?.message || 'No se pudo reasignar el sello.', 'error');
    } finally {
      setBusyToken('');
    }
  };

  const handleDeleteStamp = async (stamp) => {
    const isActive = stamp.status === 'active' || stamp.status === 'claimed';
    const firstMsg = isActive
      ? `⚠️ ATENCIÓN: El sello #${stamp.token} está ACTIVO. Si lo eliminás, el QR físico dejará de funcionar.\n\n¿Querés continuar?`
      : `¿Eliminar el token #${stamp.token} del inventario?`;

    if (!window.confirm(firstMsg)) return;
    if (
      !window.confirm(
        `Confirmación final: ¿Eliminar permanentemente el token #${stamp.token}? Esta acción no se puede deshacer.`
      )
    ) {
      return;
    }

    setBusyToken(stamp.token);
    try {
      await adminDeleteStamp(stamp.token);
      setStamps((prev) => prev.filter((item) => item.token !== stamp.token));
      showMessage(`Token #${stamp.token} eliminado del inventario.`);
    } catch (err) {
      showMessage(err?.message || 'No se pudo eliminar el token.', 'error');
    } finally {
      setBusyToken('');
    }
  };

  const profilesList = useMemo(() => {
    return Object.values(profilesById).sort((a, b) =>
      String(a.slug || a.nombre || '').localeCompare(String(b.slug || b.nombre || ''))
    );
  }, [profilesById]);

  const counts = useMemo(() => {
    let free = 0;
    let assigned = 0;
    let active = 0;
    stamps.forEach((s) => {
      if (s.status === 'active' || s.status === 'claimed') active += 1;
      else if (s.order_ref) assigned += 1;
      else free += 1;
    });
    return { total: stamps.length, free, assigned, active };
  }, [stamps]);

  const filteredStamps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return stamps.filter((stamp) => {
      const isActive = stamp.status === 'active' || stamp.status === 'claimed';
      const isAssigned = !isActive && Boolean(stamp.order_ref);
      const isFree = !isActive && !stamp.order_ref;

      if (filterStatus === 'free' && !isFree) return false;
      if (filterStatus === 'assigned' && !isAssigned) return false;
      if (filterStatus === 'active' && !isActive) return false;

      if (!q) return true;
      const linked = stamp.profile_id ? profilesById[stamp.profile_id] : null;
      const tokenMatch = String(stamp.token || '').toLowerCase().includes(q);
      const slugMatch = String(linked?.slug || '').toLowerCase().includes(q);
      const nameMatch = String(linked?.nombre || '').toLowerCase().includes(q);
      const orderMatch = String(stamp.order_ref || '').toLowerCase().includes(q);
      const customerMatch = String(stamp.customer_name || '').toLowerCase().includes(q);
      return tokenMatch || slugMatch || nameMatch || orderMatch || customerMatch;
    });
  }, [stamps, profilesById, filterStatus, searchQuery]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px', fontFamily: 'Inter, sans-serif' }}>
      {/* Header */}
      <header style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '16px' }}>
        <div>
          <h1 style={{ fontSize: '28px', color: '#FF5E5E', fontWeight: 800, margin: 0 }}>
            Sellos QR
          </h1>
          <p style={{ margin: '4px 0 0 0', fontSize: '14px', color: '#735c3f' }}>
            Generación de tokens cortos (5 caracteres), asignación a presupuestos y descarga de SVG 30×30 mm
          </p>
        </div>

        <button
          type="button"
          onClick={loadData}
          disabled={loading}
          style={{
            background: '#F4F1E1',
            color: '#4b3b28',
            border: 'none',
            padding: '10px 18px',
            borderRadius: '16px',
            fontWeight: 600,
            cursor: 'pointer',
            fontSize: '13px',
          }}
        >
          {loading ? 'Actualizando...' : 'Actualizar'}
        </button>
      </header>

      {/* Feedback Banner */}
      {feedback && (
        <div
          role="status"
          style={{
            padding: '12px 18px',
            borderRadius: '16px',
            fontSize: '14px',
            fontWeight: 600,
            background: feedback.type === 'error' ? '#FEE2E2' : '#DCFCE7',
            color: feedback.type === 'error' ? '#991B1B' : '#166534',
          }}
        >
          {feedback.text}
        </div>
      )}

      {/* Stats + Batch Generator + Assign to Order */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '16px' }}>
        <div
          style={{
            background: 'white',
            borderRadius: '24px',
            padding: '24px',
            boxShadow: '0 4px 20px rgba(0,0,0,0.03)',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
          }}
        >
          <span style={{ fontSize: '13px', fontWeight: 700, color: '#735c3f', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Inventario stamp.ar
          </span>
          <div style={{ display: 'flex', gap: '18px', alignItems: 'baseline', flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontSize: '26px', fontWeight: 800, color: '#4b3b28' }}>{counts.total}</div>
              <div style={{ fontSize: '12px', color: '#735c3f' }}>Total</div>
            </div>
            <div>
              <div style={{ fontSize: '26px', fontWeight: 800, color: '#D97706' }}>{counts.free}</div>
              <div style={{ fontSize: '12px', color: '#735c3f' }}>Libres</div>
            </div>
            <div>
              <div style={{ fontSize: '26px', fontWeight: 800, color: '#2563EB' }}>{counts.assigned}</div>
              <div style={{ fontSize: '12px', color: '#735c3f' }}>Asignados</div>
            </div>
            <div>
              <div style={{ fontSize: '26px', fontWeight: 800, color: '#16A34A' }}>{counts.active}</div>
              <div style={{ fontSize: '12px', color: '#735c3f' }}>Activos</div>
            </div>
          </div>
        </div>

        <form
          onSubmit={handleCreateBatch}
          style={{
            background: 'white',
            borderRadius: '24px',
            padding: '24px',
            boxShadow: '0 4px 20px rgba(0,0,0,0.03)',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
          }}
        >
          <span style={{ fontSize: '13px', fontWeight: 700, color: '#735c3f', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Crear lote de tokens vírgenes
          </span>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
            <input
              type="number"
              min={1}
              max={100}
              value={batchCount}
              onChange={(e) => setBatchCount(e.target.value)}
              aria-label="Cantidad de tokens a generar"
              style={{
                width: '80px',
                padding: '10px 14px',
                borderRadius: '14px',
                border: '1px solid #EAE5D3',
                background: '#FAF9F5',
                color: '#4b3b28',
                fontSize: '14px',
                fontWeight: 700,
              }}
            />
            <button
              type="submit"
              disabled={creating}
              style={{
                flex: 1,
                minWidth: '160px',
                background: '#FF5E5E',
                color: 'white',
                border: 'none',
                padding: '12px 18px',
                borderRadius: '16px',
                fontWeight: 600,
                cursor: creating ? 'wait' : 'pointer',
                fontSize: '14px',
              }}
            >
              {creating ? 'Generando...' : '+ Generar lote QR'}
            </button>
          </div>
          <span style={{ fontSize: '12px', color: '#94A3B8' }}>
            Tokens de 5 caracteres sin caracteres ambiguos (0/O/1/l/I).
          </span>
        </form>

        <form
          onSubmit={handleAssignToOrder}
          style={{
            background: 'white',
            borderRadius: '24px',
            padding: '24px',
            boxShadow: '0 4px 20px rgba(0,0,0,0.03)',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          <span style={{ fontSize: '13px', fontWeight: 700, color: '#735c3f', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Asignar token virgen a Presupuesto
          </span>
          <select
            value={selectedOrderRef}
            onChange={(e) => {
              const val = e.target.value;
              setSelectedOrderRef(val);
              const found = recentOrders.find(
                (o) => String(o.numero || o.id) === val
              );
              if (found) {
                setManualOrderRef(String(found.numero || found.id));
                setManualCustomerName(found.cliente || '');
              }
            }}
            style={{
              padding: '10px 12px',
              borderRadius: '14px',
              border: '1px solid #EAE5D3',
              background: '#FAF9F5',
              color: '#4b3b28',
              fontSize: '13px',
            }}
          >
            <option value="">Seleccionar presupuesto reciente...</option>
            {recentOrders.map((o) => (
              <option key={o.id} value={String(o.numero || o.id)}>
                #{o.numero || o.id} · {o.cliente || 'Sin nombre'}
              </option>
            ))}
          </select>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <input
              type="text"
              placeholder="N° Presupuesto"
              value={manualOrderRef}
              onChange={(e) => setManualOrderRef(e.target.value)}
              style={{
                width: '115px',
                padding: '9px 12px',
                borderRadius: '12px',
                border: '1px solid #EAE5D3',
                background: '#FAF9F5',
                color: '#4b3b28',
                fontSize: '13px',
              }}
            />
            <input
              type="text"
              placeholder="Cliente"
              value={manualCustomerName}
              onChange={(e) => setManualCustomerName(e.target.value)}
              style={{
                flex: 1,
                minWidth: '120px',
                padding: '9px 12px',
                borderRadius: '12px',
                border: '1px solid #EAE5D3',
                background: '#FAF9F5',
                color: '#4b3b28',
                fontSize: '13px',
              }}
            />
          </div>

          <button
            type="submit"
            disabled={assigning || counts.free === 0}
            style={{
              background: '#4b3b28',
              color: 'white',
              border: 'none',
              padding: '11px 16px',
              borderRadius: '14px',
              fontWeight: 600,
              cursor: assigning || counts.free === 0 ? 'not-allowed' : 'pointer',
              fontSize: '13px',
              opacity: counts.free === 0 ? 0.6 : 1,
            }}
          >
            {assigning ? 'Asignando...' : 'Asignar siguiente token virgen'}
          </button>
        </form>
      </div>

      {/* Filters & Search */}
      <div
        style={{
          background: 'white',
          borderRadius: '24px',
          padding: '20px 24px',
          boxShadow: '0 4px 20px rgba(0,0,0,0.03)',
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
        }}
      >
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {[
            { id: 'all', label: `Todos (${counts.total})` },
            { id: 'free', label: `Vírgenes libres (${counts.free})` },
            { id: 'assigned', label: `Asignados (${counts.assigned})` },
            { id: 'active', label: `Activos (${counts.active})` },
          ].map((tab) => {
            const active = filterStatus === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterStatus(tab.id)}
                style={{
                  background: active ? '#FF5E5E' : '#F4F1E1',
                  color: active ? 'white' : '#495D56',
                  border: 'none',
                  padding: '8px 16px',
                  borderRadius: '14px',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <input
          type="text"
          placeholder="Buscar por token, @slug, presupuesto o cliente..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          style={{
            minWidth: '240px',
            flex: '0 1 320px',
            padding: '10px 14px',
            borderRadius: '14px',
            border: '1px solid #EAE5D3',
            background: '#FAF9F5',
            color: '#4b3b28',
            fontSize: '13px',
          }}
        />
      </div>

      {/* Stamps List */}
      <div
        style={{
          background: 'white',
          borderRadius: '24px',
          padding: '24px',
          boxShadow: '0 4px 20px rgba(0,0,0,0.03)',
        }}
      >
        {loading ? (
          <p style={{ margin: 0, color: '#735c3f', fontSize: '14px' }}>
            Cargando sellos desde stamp.ar...
          </p>
        ) : filteredStamps.length === 0 ? (
          <p style={{ margin: 0, color: '#735c3f', fontSize: '14px' }}>
            No hay sellos que coincidan con el filtro actual.
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {filteredStamps.map((stamp) => {
              const linkedProfile = stamp.profile_id ? profilesById[stamp.profile_id] : null;
              const isActive = stamp.status === 'active' || stamp.status === 'claimed';
              const isAssigned = !isActive && Boolean(stamp.order_ref);
              const isBusy = busyToken === stamp.token;
              const qrPayload = buildStampQrPayload(stamp.token);

              return (
                <div
                  key={stamp.token}
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '12px',
                    padding: '14px 18px',
                    borderRadius: '18px',
                    background: isActive ? '#FAF9F5' : isAssigned ? '#EFF6FF' : '#F4F1E1',
                    border: '1px solid rgba(75, 59, 40, 0.08)',
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: '220px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                      <span
                        style={{
                          fontFamily: 'monospace',
                          fontWeight: 800,
                          fontSize: '16px',
                          color: '#4b3b28',
                        }}
                      >
                        #{stamp.token}
                      </span>

                      <span
                        style={{
                          padding: '3px 10px',
                          borderRadius: '999px',
                          fontSize: '11px',
                          fontWeight: 700,
                          background: isActive
                            ? '#DCFCE7'
                            : isAssigned
                              ? '#DBEAFE'
                              : '#FEF3C7',
                          color: isActive
                            ? '#166534'
                            : isAssigned
                              ? '#1E40AF'
                              : '#92400E',
                        }}
                      >
                        {isActive
                          ? 'ACTIVO'
                          : isAssigned
                            ? `Asignado a Presupuesto #${stamp.order_ref} (Sin activar)`
                            : 'VIRGEN LIBRE'}
                      </span>

                      {stamp.customer_name && (
                        <span style={{ fontSize: '12px', fontWeight: 600, color: '#4b3b28' }}>
                          {stamp.customer_name}
                        </span>
                      )}

                      {stamp.batch && (
                        <span style={{ fontSize: '12px', color: '#735c3f' }}>
                          {stamp.batch}
                        </span>
                      )}
                    </div>

                    <div style={{ fontSize: '12px', color: '#495D56', fontFamily: 'monospace' }}>
                      QR: {qrPayload}
                    </div>

                    {isActive && linkedProfile?.slug && (
                      <div style={{ fontSize: '13px', color: '#4b3b28' }}>
                        Slug vinculado:{' '}
                        <a
                          href={`${STAMPAR_PUBLIC_BASE_URL}/${linkedProfile.slug}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{
                            fontFamily: 'monospace',
                            fontWeight: 700,
                            color: '#FF5E5E',
                            textDecoration: 'underline',
                          }}
                        >
                          @{linkedProfile.slug}
                        </a>
                        {linkedProfile.nombre ? ` · ${linkedProfile.nombre}` : ''}
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                    <button
                      type="button"
                      onClick={() => downloadStampQrSvg(stamp.token, 30)}
                      style={{
                        background: '#4b3b28',
                        color: 'white',
                        border: 'none',
                        padding: '10px 16px',
                        borderRadius: '14px',
                        fontSize: '13px',
                        fontWeight: 600,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      Descargar SVG 30×30 mm
                    </button>

                    <button
                      type="button"
                      onClick={() => openReassignModal(stamp)}
                      disabled={isBusy}
                      style={{
                        background: 'white',
                        color: '#4b3b28',
                        border: '1px solid #EAE5D3',
                        padding: '10px 12px',
                        borderRadius: '14px',
                        fontSize: '12px',
                        fontWeight: 600,
                        cursor: isBusy ? 'wait' : 'pointer',
                      }}
                    >
                      Reasignar
                    </button>

                    {(isActive || isAssigned) && (
                      <button
                        type="button"
                        onClick={() => handleUnlinkStamp(stamp)}
                        disabled={isBusy}
                        style={{
                          background: 'white',
                          color: '#735c3f',
                          border: '1px solid #EAE5D3',
                          padding: '10px 12px',
                          borderRadius: '14px',
                          fontSize: '12px',
                          fontWeight: 600,
                          cursor: isBusy ? 'wait' : 'pointer',
                        }}
                      >
                        Desvincular
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleDeleteStamp(stamp)}
                      disabled={isBusy}
                      style={{
                        background: 'transparent',
                        color: '#991B1B',
                        border: '1px solid #FECACA',
                        padding: '10px 12px',
                        borderRadius: '14px',
                        fontSize: '12px',
                        fontWeight: 600,
                        cursor: isBusy ? 'wait' : 'pointer',
                      }}
                    >
                      Eliminar
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal Reasignar Perfil */}
      {reassignTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Reasignar sello #${reassignTarget.token}`}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(75, 59, 40, 0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px',
            zIndex: 50,
          }}
        >
          <form
            onSubmit={handleConfirmReassign}
            style={{
              width: '100%',
              maxWidth: '440px',
              background: 'white',
              borderRadius: '24px',
              padding: '24px',
              boxShadow: '0 20px 50px rgba(0,0,0,0.18)',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px',
            }}
          >
            <div>
              <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: '#4b3b28' }}>
                Reasignar sello #{reassignTarget.token}
              </h2>
              <p style={{ margin: '4px 0 0 0', fontSize: '13px', color: '#735c3f' }}>
                Elegí el perfil de stamp.ar al que querés vincular este QR físico.
              </p>
            </div>

            <select
              value={reassignProfileId}
              onChange={(e) => setReassignProfileId(e.target.value)}
              disabled={busyToken === reassignTarget.token}
              style={{
                padding: '11px 12px',
                borderRadius: '14px',
                border: '1px solid #EAE5D3',
                background: '#FAF9F5',
                color: '#4b3b28',
                fontSize: '13px',
              }}
            >
              <option value="">Seleccionar perfil (@slug · nombre)...</option>
              {profilesList.map((p) => (
                <option key={p.id} value={p.id}>
                  @{p.slug || 'sin-slug'} · {p.nombre || 'Sin nombre'}
                </option>
              ))}
            </select>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '4px' }}>
              <button
                type="button"
                onClick={() => {
                  setReassignTarget(null);
                  setReassignProfileId('');
                }}
                disabled={busyToken === reassignTarget.token}
                style={{
                  background: '#F4F1E1',
                  color: '#4b3b28',
                  border: 'none',
                  padding: '10px 16px',
                  borderRadius: '14px',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busyToken === reassignTarget.token || !reassignProfileId}
                style={{
                  background: '#FF5E5E',
                  color: 'white',
                  border: 'none',
                  padding: '10px 18px',
                  borderRadius: '14px',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: busyToken === reassignTarget.token ? 'wait' : 'pointer',
                  opacity: !reassignProfileId ? 0.6 : 1,
                }}
              >
                {busyToken === reassignTarget.token ? 'Guardando...' : 'Guardar reasignación'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
