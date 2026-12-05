// =================================================================
// ARCHIVO: /src/features/cashier/CashierPrinterToolsPage.tsx
// Herramienta de impresoras para el cajero: estado operativo en vivo,
// prueba de impresión, y gestión de impresoras (IP/puerto TCP) y
// estaciones — la misma potencia que Admin, disponible en Caja.
// =================================================================
import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FiArrowLeft } from 'react-icons/fi';
import { MdPrint, MdRefresh, MdWifi, MdWifiOff, MdScience } from 'react-icons/md';
import PrinterManagement from '../admin/components/printers/PrinterManagement';
import StationManagement from '../admin/components/stations/StationManagement';
import { printersAPI, type OperationalCheckResponse } from '../admin/components/printers/api/printersAPI';

const CashierPrinterToolsPage: React.FC = () => {
  const navigate = useNavigate();
  const [check, setCheck] = useState<OperationalCheckResponse | null>(null);
  const [checking, setChecking] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const runCheck = useCallback(async () => {
    setChecking(true);
    try {
      const result = await printersAPI.operationalCheck();
      setCheck(result);
    } catch {
      setCheck(null);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void runCheck();
  }, [runCheck]);

  const handleTest = async (id: string, name: string) => {
    setTestingId(id);
    setToast(null);
    try {
      const result = await printersAPI.test(id);
      setToast(
        result.success
          ? { type: 'ok', msg: result.message || `Prueba enviada a ${name}` }
          : { type: 'err', msg: result.error || result.message || `La prueba a ${name} falló` }
      );
    } catch (err: any) {
      setToast({ type: 'err', msg: err?.response?.data?.error || `No se pudo probar ${name}` });
    } finally {
      setTestingId(null);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-purple-50 via-pink-50 to-blue-50 p-4 md:p-6">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Encabezado */}
        <div className="flex items-center gap-3">
          <button
            onClick={() => navigate('/dashboard')}
            className="w-10 h-10 rounded-xl bg-white shadow-sm border border-slate-200 text-slate-600 hover:bg-slate-100 flex items-center justify-center"
            title="Volver"
          >
            <FiArrowLeft size={20} />
          </button>
          <div>
            <h1 className="text-2xl font-black text-slate-800">Impresoras y Estaciones</h1>
            <p className="text-sm text-slate-500">Estado, pruebas y configuración TCP — igual que en Admin</p>
          </div>
        </div>

        {/* Estado operativo */}
        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-indigo-100 text-indigo-600 flex items-center justify-center text-xl">
                <MdPrint size={22} />
              </div>
              <div>
                <h2 className="font-black text-slate-800 leading-tight">Estado de impresión</h2>
                <p className="text-xs text-slate-500">
                  {check
                    ? `${check.operational_count} de ${check.active_count} impresoras activas operativas`
                    : 'Verificando conectividad de impresoras...'}
                </p>
              </div>
            </div>
            <button
              onClick={() => void runCheck()}
              disabled={checking}
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 transition-colors disabled:opacity-50"
            >
              <MdRefresh size={18} className={checking ? 'animate-spin' : ''} />
              {checking ? 'Verificando...' : 'Revisar estado'}
            </button>
          </div>

          {toast && (
            <div
              className={`mt-4 rounded-xl px-4 py-3 text-sm font-semibold ${
                toast.type === 'ok' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-red-50 text-red-700 border border-red-200'
              }`}
            >
              {toast.msg}
            </div>
          )}

          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {(check?.printers ?? []).map((printer) => (
              <div
                key={printer.id}
                className={`rounded-2xl border p-4 flex items-center justify-between gap-3 ${
                  printer.ok ? 'border-emerald-200 bg-emerald-50/60' : 'border-red-200 bg-red-50/60'
                }`}
              >
                <div className="min-w-0">
                  <p className="font-bold text-slate-800 text-sm truncate flex items-center gap-1.5">
                    {printer.ok ? <MdWifi className="text-emerald-600" size={16} /> : <MdWifiOff className="text-red-600" size={16} />}
                    {printer.name}
                  </p>
                  <p className={`text-xs mt-0.5 truncate ${printer.ok ? 'text-emerald-600' : 'text-red-600'}`}>
                    {printer.ok ? 'Conectada' : printer.error || 'Sin conexión'}
                  </p>
                </div>
                <button
                  onClick={() => handleTest(printer.id, printer.name)}
                  disabled={testingId === printer.id}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-bold hover:bg-slate-50 transition-colors disabled:opacity-50 shrink-0"
                  title="Enviar impresión de prueba"
                >
                  <MdScience size={15} />
                  {testingId === printer.id ? 'Enviando...' : 'Probar'}
                </button>
              </div>
            ))}

            {check && check.printers.length === 0 && (
              <div className="sm:col-span-2 lg:col-span-3 rounded-2xl border border-slate-200 bg-slate-50 p-6 text-center text-slate-500 text-sm font-semibold">
                No hay impresoras activas configuradas todavía.
              </div>
            )}
          </div>
        </div>

        {/* Gestión de impresoras (IP / puerto / tipo / estación) */}
        <PrinterManagement />

        {/* Gestión de estaciones */}
        <StationManagement />
      </div>
    </div>
  );
};

export default CashierPrinterToolsPage;
