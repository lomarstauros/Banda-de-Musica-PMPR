'use client';

import Link from 'next/link';
import { motion, AnimatePresence } from 'motion/react';
import { useEffect, useState, useMemo } from 'react';
import { useFirebase } from '@/components/providers/firebase-provider';
import { doc, getDoc, collection, query, orderBy, limit, getDocs, onSnapshot, where, writeBatch, serverTimestamp } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useRouter } from 'next/navigation';
import { LogoutButton } from '@/components/ui/logout-button';
import { generateScalePDF } from '@/lib/pdf-generator';
import { fmtDate, normalizeDateToYMD, getTodayYMD } from '@/lib/format-date';
import { getCurrentMilitaryStatus } from '@/lib/military-status';
import { getFormatColors } from '@/lib/scale-formats';
import { canAccessReports } from '@/lib/permissions';
import { AppTutorialModal } from '@/components/ui/app-tutorial-modal';

export default function DashboardPage() {
  const { user, profile: authProfile, unreadNotificationsCount, loading: authLoading } = useFirebase();
  const router = useRouter();
  const [profile, setProfile] = useState<{ 
    war_name?: string; 
    rank?: string; 
    name?: string;
    photo_url?: string; 
    instrument?: string;
    militaryStatus?: string;
    statusStartDate?: string;
    statusEndDate?: string;
    role?: string;
  } | null>(() => authProfile);

  // Escalas brutas visíveis e relógio em tempo real
  const [rawVisibleScales, setRawVisibleScales] = useState<any[]>([]);
  const [currentDateTime, setCurrentDateTime] = useState<Date>(() => new Date());

  const [returningTomorrow, setReturningTomorrow] = useState<any[]>([]);
  const [loadingScales, setLoadingScales] = useState(true);
  const unreadCount = unreadNotificationsCount;
  const [viewedScales, setViewedScales] = useState<Record<string, { confirmed: boolean; notifId: string | null }>>({});
  const [verifying, setVerifying] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);
  const [isInactive, setIsInactive] = useState(false);

  // Sincroniza profile com o FirebaseProvider imediatamente
  useEffect(() => {
    if (authProfile) setProfile(authProfile);
  }, [authProfile]);

  // Estados da interface desktop estilo Átrio
  const [activeScaleIndex, setActiveScaleIndex] = useState(0);
  const [listFilter, setListFilter] = useState<'todas' | 'pendentes'>('todas');
  const [showTutorial, setShowTutorial] = useState(false);

  // Gestos de Touch / Swipe horizontal no celular
  const [touchStartX, setTouchStartX] = useState<number | null>(null);
  const [touchStartY, setTouchStartY] = useState<number | null>(null);
  const [swipeDirection, setSwipeDirection] = useState<number>(0);

  // Timer leve a cada 30s para atualizar o relógio e avançar a escala assim que seu horário passar
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentDateTime(new Date());
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  // Verifica se o usuário solicitou o tutorial via URL (ex: vindo do Perfil)
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('tutorial') === 'true') {
        setShowTutorial(true);
      }
    }
  }, []);

  /**
   * Verifica se uma escala já passou do seu horário de início.
   * Se a escala já passou do horário de início hoje (ou de datas anteriores),
   * ela deixa de ser exibida como a primeira/próxima escala da tela inicial.
   */
  const isScaleStartedOrPast = (scale: any, now: Date): boolean => {
    if (!scale || !scale.date) return false;
    const sDate = normalizeDateToYMD(scale.date);
    if (!sDate) return false;

    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    const todayYmd = `${y}-${m}-${d}`;

    // 1. Data anterior a hoje -> já passou
    if (sDate < todayYmd) return true;

    // 2. Data posterior a hoje (amanhã em diante) -> ainda não iniciou
    if (sDate > todayYmd) return false;

    // 3. Data é HOJE: compara a hora atual com o horário de início da escala
    const currentMinutes = now.getHours() * 60 + now.getMinutes();

    const rawTime = String(scale.startTime || scale.time || scale.departureTime || '').trim();
    if (!rawTime) {
      // Sem horário de início cadastrado, permanece até o fim do dia
      return false;
    }

    const match = rawTime.match(/(\d{1,2}):(\d{2})/);
    if (!match) return false;

    const scaleMinutes = parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
    // Assim que a hora atual alcançar ou passar do início da escala, ela já iniciou
    return currentMinutes >= scaleMinutes;
  };

  // Cálculo reativo de Próximas Escalas (ordenadas pelo próximo horário) e Escalas Passadas
  const { futureScales, pastScales } = useMemo(() => {
    const future: any[] = [];
    const past: any[] = [];

    rawVisibleScales.forEach(s => {
      if (isScaleStartedOrPast(s, currentDateTime)) {
        past.push(s);
      } else {
        future.push(s);
      }
    });

    // Próximas escalas: data mais próxima e horário mais próximo primeiro
    future.sort((a, b) => {
      const dateA = normalizeDateToYMD(a?.date);
      const dateB = normalizeDateToYMD(b?.date);
      const dateComp = String(dateA).localeCompare(String(dateB));
      if (dateComp !== 0) return dateComp;
      const timeA = String(a?.startTime || a?.time || a?.departureTime || '00:00');
      const timeB = String(b?.startTime || b?.time || b?.departureTime || '00:00');
      return timeA.localeCompare(timeB);
    });

    // Escalas anteriores: da mais recente para a mais antiga
    past.sort((a, b) => {
      const dateA = normalizeDateToYMD(a?.date);
      const dateB = normalizeDateToYMD(b?.date);
      const dateComp = String(dateB).localeCompare(String(dateA));
      if (dateComp !== 0) return dateComp;
      const timeA = String(a?.startTime || a?.time || a?.departureTime || '00:00');
      const timeB = String(b?.startTime || b?.time || b?.departureTime || '00:00');
      return timeB.localeCompare(timeA);
    });

    return { futureScales: future, pastScales: past };
  }, [rawVisibleScales, currentDateTime]);

  const nextScales = futureScales;
  const historyScales = pastScales;

  // Garante que o activeScaleIndex não aponte para um índice inexistente se escalas forem concluídas
  useEffect(() => {
    if (activeScaleIndex >= nextScales.length && nextScales.length > 0) {
      setActiveScaleIndex(0);
    }
  }, [nextScales.length, activeScaleIndex]);

  // Handlers para rolagem / swipe com o dedo no celular
  const handleTouchStart = (e: React.TouchEvent) => {
    setTouchStartX(e.touches[0].clientX);
    setTouchStartY(e.touches[0].clientY);
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX === null || touchStartY === null) return;
    const touchEndX = e.changedTouches[0].clientX;
    const touchEndY = e.changedTouches[0].clientY;

    const diffX = touchStartX - touchEndX;
    const diffY = touchStartY - touchEndY;

    // Detecta arrasto predominantemente horizontal com distância mínima de 40px
    if (Math.abs(diffX) > Math.abs(diffY) && Math.abs(diffX) > 40) {
      if (diffX > 0) {
        // Deslizar para a ESQUERDA -> Avança para a próxima escala
        if (activeScaleIndex < nextScales.length - 1) {
          setSwipeDirection(1);
          setActiveScaleIndex(prev => prev + 1);
        }
      } else {
        // Deslizar para a DIREITA -> Volta para a escala anterior
        if (activeScaleIndex > 0) {
          setSwipeDirection(-1);
          setActiveScaleIndex(prev => prev - 1);
        }
      }
    }

    setTouchStartX(null);
    setTouchStartY(null);
  };

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      router.push('/login');
      return;
    }

    // Carregamento instantâneo do cache de escalas se disponível
    try {
      const cacheKey = `dashboard_scales_${user.uid}`;
      const cachedRaw = sessionStorage.getItem(cacheKey);
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw);
        if (cached && Array.isArray(cached.visibleScales)) {
          setRawVisibleScales(cached.visibleScales);
          setLoadingScales(false);
        } else if (cached && Array.isArray(cached.futureScales)) {
          setRawVisibleScales([...cached.futureScales, ...(cached.pastScales || [])]);
          setLoadingScales(false);
        }
      }
    } catch {}

    const fetchDashboardData = async () => {
      try {
        // 1. Fetch Profile (se não tiver ainda do context)
        let profileData = authProfile;
        if (!profileData) {
          const docRef = doc(db, 'profiles', user.uid);
          const docSnap = await getDoc(docRef);
          if (docSnap.exists()) {
            profileData = docSnap.data();
          }
        }

        if (profileData) {
          if (profileData.role?.toLowerCase() !== 'master') {
            if (profileData.status === 'pending') {
              setIsPending(true);
              setLoadingScales(false);
              return;
            }
            if (profileData.status === 'inactive' || profileData.active === false) {
              setIsInactive(true);
              setLoadingScales(false);
              return;
            }
          }
          setProfile(profileData);

          // 2. Fetch Scales
          const userRole = (profileData.role || '').toLowerCase();
          const userInstrument = (profileData.instrument || '').trim().toLowerCase();
          const FULL_VISIBILITY_ROLES = ['administrativo', 'regente', 'comando', 'sargenteante'];
          const isManagerOrAdmin = 
            userRole === 'admin' || 
            userRole === 'master' || 
            userRole === 'manager' || 
            userRole === 'sargenteante' || 
            userRole === 'comando' || 
            user.email === 'heliomardejesus87@gmail.com';

          const hasFullVisibility = isManagerOrAdmin || FULL_VISIBILITY_ROLES.includes(userInstrument);

          const scalesRef = collection(db, 'scales');
          const querySnapshot = await getDocs(scalesRef);

          const allScales = querySnapshot.docs.map(d => {
            const data = d.data();
            const normDate = normalizeDateToYMD(data.date);
            return {
              id: d.id,
              ...data,
              date: normDate || data.date,
            };
          }) as any[];

          const visibleScales = allScales.filter((scale: any) => {
            if (!scale || scale.isForecast) return false;
            if (hasFullVisibility) return true;
            return Array.isArray(scale.musicians) && scale.musicians.some((m: any) => m?.id === user.uid);
          });

          setRawVisibleScales(visibleScales);
          setActiveScaleIndex(0);

          // Salva em cache de sessão para renderização imediata nos próximos acessos
          try {
            sessionStorage.setItem(`dashboard_scales_${user.uid}`, JSON.stringify({
              visibleScales
            }));
          } catch {}

          // 3. Admin Notification for Leaves Ending Tomorrow
          if (profileData.role === 'admin' || profileData.role === 'master') {
            try {
              const qProfiles = query(collection(db, 'profiles'), where('militaryStatus', '!=', 'Ativo'));
              const profilesSnap = await getDocs(qProfiles);
              
              const localTodayStr = getTodayYMD();

              const returning = profilesSnap.docs
                .map(d => ({ id: d.id, ...d.data() }))
                .filter((p: any) => !p.statusIndefinite && p.statusEndDate === localTodayStr);
                
              setReturningTomorrow(returning);
            } catch (err) {
              console.error('Erro ao buscar retornos previstos:', err);
            }
          }
        }
      } catch (e) {
        console.error("Erro ao carregar dados do dashboard:", e);
      } finally {
        setLoadingScales(false);
      }
    };
    fetchDashboardData();
  }, [user, authLoading, authProfile, router]);

  // Carregar status de visualização/confirmação das escalas
  useEffect(() => {
    if (!user || authLoading || isPending) return;

    const qAllNotifs = query(
      collection(db, 'notifications'),
      where('userId', '==', user.uid)
    );
    const unsubAll = onSnapshot(qAllNotifs, (snapshot) => {
      const map: Record<string, { confirmed: boolean; notifId: string | null }> = {};
      snapshot.docs.forEach((d) => {
        const data = d.data();
        if (data.scaleId) {
          map[data.scaleId] = {
            confirmed: !!data.read,
            notifId: d.id,
          };
        }
      });
      setViewedScales(map);
    }, (err) => {
      console.error("Erro no listener de confirmações:", err);
    });

    return () => unsubAll();
  }, [user, authLoading, isPending]);

  const displayName = profile ? `${profile.rank || ''} ${profile.war_name || profile.name || ''}`.trim() || 'Sem nome' : 'Carregando...';
  const firstName = profile?.war_name || (typeof profile?.name === 'string' ? profile.name.split(' ')[0] : '') || 'Militar';
  const displayInstrument = profile?.instrument ? `Banda PMPR - ${profile.instrument}` : 'Banda PMPR';
  const displayPhoto = profile?.photo_url || null;
  const roleBadge = profile?.role === 'master' ? 'MASTER' : profile?.role === 'admin' ? 'ADM' : 'MÚSICO';

  // Data atual por extenso em caixa alta
  const todayFormatted = useMemo(() => {
    try {
      return new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })
        .format(new Date())
        .toUpperCase();
    } catch {
      return '';
    }
  }, []);

  const handleVerify = async (e: React.MouseEvent, scale: any) => {
    e.preventDefault();
    if (!user || verifying === scale.id) return;
    const alreadyConfirmed = viewedScales[scale.id]?.confirmed;
    if (alreadyConfirmed) return;

    setVerifying(scale.id);
    try {
      const batch = writeBatch(db);
      const existing = viewedScales[scale.id];

      if (existing?.notifId) {
        batch.update(doc(db, 'notifications', existing.notifId), {
          read: true,
          confirmedAt: serverTimestamp(),
        });
      } else {
        const notifRef = doc(collection(db, 'notifications'));
        const profileData = profile as any;
        batch.set(notifRef, {
          userId: user.uid,
          scaleId: scale.id,
          scaleTitle: scale.title,
          scaleDate: scale.date,
          userName: profileData?.war_name || profileData?.name || 'Músico',
          userRank: profileData?.rank || '',
          type: 'scale_view',
          read: true,
          confirmedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
        });
      }
      await batch.commit();
      setViewedScales(prev => ({
        ...prev,
        [scale.id]: { confirmed: true, notifId: prev[scale.id]?.notifId || null }
      }));
    } catch (err) {
      console.error('Erro ao confirmar visualização:', err);
    } finally {
      setVerifying(null);
    }
  };

  // Escala em destaque selecionada
  const currentFeaturedScale = nextScales[activeScaleIndex] || nextScales[0] || null;

  // Verifica se o militar logado está escalado em uma escala específica
  const isUserInScale = (scaleItem: any, userId?: string | null): boolean => {
    if (!scaleItem || !userId) return false;
    // 1. Efetivo de músicos escalados
    if (Array.isArray(scaleItem.musicians)) {
      if (scaleItem.musicians.some((m: any) => (typeof m === 'object' ? m?.id : m) === userId)) {
        return true;
      }
    }
    // 2. Chefe do serviço
    if (scaleItem.serviceChief) {
      const chiefId = typeof scaleItem.serviceChief === 'object' ? scaleItem.serviceChief?.id : scaleItem.serviceChief;
      if (chiefId === userId) return true;
    }
    // 3. Expediente administrativo e comissões
    if (scaleItem.expediente) {
      const exp = scaleItem.expediente;
      const keyRoles = [
        exp.regenteMaestroId,
        exp.regenteId,
        exp.sargenteacaoId,
        exp.arquivoId,
        exp.p4FinancasTransporteId,
      ];
      if (keyRoles.includes(userId)) return true;
      const inGroup = (arr: any) => Array.isArray(arr) && arr.some((item: any) => (typeof item === 'object' ? item?.id : item) === userId);
      if (inGroup(exp.administrativo) || inGroup(exp.permanencia) || inGroup(exp.obra)) return true;
    }
    return false;
  };

  // Formatação de data em badge (DOM 01/11)
  const formatBadgeDate = (dateStr: string) => {
    try {
      const norm = normalizeDateToYMD(dateStr);
      const d = new Date(`${norm}T12:00:00`);
      const dayOfWeek = d.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '').toUpperCase();
      const day = String(d.getDate()).padStart(2, '0');
      const month = String(d.getMonth() + 1).padStart(2, '0');
      return { dayOfWeek, dateFormatted: `${day}/${month}` };
    } catch {
      return { dayOfWeek: '---', dateFormatted: '--/--' };
    }
  };

  // Filtragem da coluna lateral direita
  const filteredNextScales = useMemo(() => {
    if (listFilter === 'pendentes') {
      return nextScales.filter(s => !viewedScales[s.id]?.confirmed && s.classification !== 'folga');
    }
    return nextScales;
  }, [nextScales, listFilter, viewedScales]);

  // Retorna se uma data é hoje ou amanhã
  const getDateLabel = (dateStr?: string) => {
    if (!dateStr) return '';
    const norm = normalizeDateToYMD(dateStr);
    const todayStr = getTodayYMD();
    const now = new Date();
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const tomorrowStr = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;

    if (norm === todayStr) return 'HOJE';
    if (norm === tomorrowStr) return 'AMANHÃ';
    return fmtDate(norm);
  };

  if (isInactive) {
    return (
      <div className="bg-background-light dark:bg-background-dark min-h-screen flex items-center justify-center p-6 text-center font-sans">
        <div className="bg-[#0b101b]/95 backdrop-blur-2xl p-8 rounded-3xl shadow-2xl shadow-black/80 border border-white/[0.08] max-w-sm flex flex-col items-center text-white">
          <div className="size-20 rounded-full border-4 border-red-100 dark:border-red-900/30 bg-red-50 dark:bg-red-900/10 flex items-center justify-center text-red-500 dark:text-red-400 mb-4 ring-8 ring-red-50 dark:ring-red-900/5">
            <span className="material-symbols-outlined text-[40px]">person_off</span>
          </div>
          <h2 className="text-[#111318] dark:text-white text-xl font-bold mb-2">Acesso Inativo</h2>
          <p className="text-gray-500 dark:text-gray-400 text-sm leading-relaxed mb-6">
            O seu acesso ao aplicativo da Banda de Música da PMPR está temporariamente inativo ou foi bloqueado. Para reativação, procure a Sargenteação ou o Comando da Banda.
          </p>
          <LogoutButton />
        </div>
      </div>
    );
  }

  if (isPending) {
    return (
      <div className="bg-background-light dark:bg-background-dark min-h-screen flex items-center justify-center p-6 text-center font-sans">
        <div className="bg-[#0b101b]/95 backdrop-blur-2xl p-8 rounded-3xl shadow-2xl shadow-black/80 border border-white/[0.08] max-w-sm flex flex-col items-center text-white">
          <div className="size-20 rounded-full border-4 border-amber-100 dark:border-amber-900/30 bg-amber-50 dark:bg-amber-900/10 flex items-center justify-center text-amber-500 dark:text-amber-400 mb-4 ring-8 ring-amber-50 dark:ring-amber-900/5">
            <span className="material-symbols-outlined text-[40px] animate-pulse">hourglass_empty</span>
          </div>
          <h2 className="text-[#111318] dark:text-white text-xl font-bold mb-2">Conta em Análise</h2>
          <p className="text-gray-500 dark:text-gray-400 text-sm leading-relaxed mb-6">
            O seu cadastro foi recebido com sucesso na base de dados, mas o acesso ao escalonamento precisa ser liberado oficialmente por um Gestor do Comando. Retorne mais tarde.
          </p>
          <LogoutButton />
        </div>
      </div>
    );
  }

  return (
    <div className="bg-[#070b12] text-slate-100 font-sans min-h-screen flex flex-col antialiased selection:bg-blue-500/30">
      
      {/* Main Workspace Content Area */}
      <main className="flex-1 flex flex-col gap-6 min-w-0 w-full px-4 sm:px-6 lg:px-0 py-4 sm:py-6">
        
        {/* Top Bar on Desktop */}
          <section className="hidden lg:flex items-center justify-between pb-3 border-b border-white/[0.06]">
            <div className="flex flex-col">
              <span className="text-[11px] font-bold uppercase tracking-widest text-slate-400">
                {todayFormatted}
              </span>
              <div className="flex items-center gap-3 mt-1">
                <h1 className="text-2xl font-black text-white tracking-tight">
                  Olá, {firstName}
                </h1>
                <span className="bg-blue-500/15 text-blue-400 border border-blue-500/30 text-[11px] font-extrabold px-2.5 py-0.5 rounded-md uppercase tracking-wider">
                  {roleBadge}
                </span>
              </div>
            </div>

            {/* Profile & Notifications right pill */}
            <div className="flex items-center gap-2.5">
              <button 
                id="tour-help-button"
                onClick={() => setShowTutorial(true)}
                className="relative flex size-10 items-center justify-center rounded-xl bg-white/[0.04] border border-white/[0.08] text-slate-300 hover:text-white hover:bg-white/[0.08] hover:border-blue-500/40 transition-all shadow-md cursor-pointer group"
                title="Tutorial do Aplicativo (Guia Rápido)"
              >
                <span className="material-symbols-outlined text-[20px] text-blue-400 group-hover:scale-110 transition-transform">help_outline</span>
              </button>

              <Link 
                href="/notifications" 
                className="relative flex size-10 items-center justify-center rounded-xl bg-white/[0.04] border border-white/[0.08] text-slate-300 hover:text-white hover:bg-white/[0.08] hover:border-blue-500/40 transition-all shadow-md"
                title="Notificações"
              >
                <span className="material-symbols-outlined text-[20px]">notifications</span>
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 size-4 bg-amber-500 rounded-full flex items-center justify-center text-[9px] font-black text-slate-950 shadow-sm">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </Link>

              <div className="flex items-center gap-3 pl-3.5 pr-2 py-1.5 rounded-2xl bg-white/[0.04] border border-white/[0.08] shadow-lg">
                <div className="flex flex-col text-right">
                  <span className="text-sm font-bold text-white leading-tight">{displayName}</span>
                  <span className="text-[11px] text-slate-400 font-medium">{profile?.instrument || 'Banda de Música'}</span>
                </div>
                <div className="relative">
                  {displayPhoto ? (
                    <div
                      className="bg-center bg-no-repeat aspect-square bg-cover rounded-full size-10 border-2 border-blue-500/30 shadow-sm"
                      style={{ backgroundImage: `url(${displayPhoto})` }}
                    ></div>
                  ) : (
                    <div className="bg-blue-600/20 text-blue-400 aspect-square rounded-full size-10 border border-blue-500/30 flex items-center justify-center font-bold text-sm uppercase shadow-inner">
                      {profile?.war_name?.[0] || '?'}
                    </div>
                  )}
                  <div className="absolute bottom-0 right-0 size-2.5 bg-emerald-500 border-2 border-[#070b12] rounded-full"></div>
                </div>
                <div className="border-l border-white/[0.08] pl-1 ml-1">
                  <LogoutButton />
                </div>
              </div>
            </div>
          </section>

          {/* Active Leave Alert */}
          {profile && getCurrentMilitaryStatus(profile) && (
            <section className="bg-red-500/10 border border-red-500/20 rounded-2xl p-4 flex items-start gap-3 shadow-md">
              <div className="size-10 rounded-full bg-red-500/20 flex items-center justify-center text-red-400 shrink-0">
                <span className="material-symbols-outlined text-[24px]">event_busy</span>
              </div>
              <div className="flex flex-col">
                <h4 className="text-red-400 font-bold text-sm">Afastamento Ativo</h4>
                <p className="text-red-300/80 text-xs leading-relaxed">
                  Você está atualmente em situação de <strong className="uppercase">{getCurrentMilitaryStatus(profile)}</strong> até {fmtDate(profile.statusEndDate)}. Durante este período, você não poderá ser escalado para novos eventos.
                </p>
              </div>
            </section>
          )}

          {/* Admin Notification for Leaves Ending Today */}
          {returningTomorrow.length > 0 && (
            <section className="bg-amber-500/10 border border-amber-500/20 rounded-2xl p-4 flex flex-col gap-3 shadow-md">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-amber-400">warning</span>
                  <h4 className="text-amber-400 font-bold text-sm">Retornos Previstos para Amanhã</h4>
                </div>
                <Link href="/admin/unavailable?tab=upcoming">
                  <button className="text-xs font-bold text-amber-400 hover:underline flex items-center gap-1">
                    Ver Próximos Retornos
                    <span className="material-symbols-outlined text-[14px]">arrow_forward</span>
                  </button>
                </Link>
              </div>
              <div className="flex flex-col gap-2">
                {returningTomorrow.map((m: any) => (
                  <div key={m.id} className="text-amber-200/90 text-xs">
                    • O período de <strong className="uppercase">{m.militaryStatus}</strong> de <strong>{m.rank} {m.war_name || m.name}</strong> se encerra hoje. Retorno automático previsto para amanhã.
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* 2 COLUMNS ON DESKTOP: Left (Featured Scale) | Right (Upcoming Scale Cards) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            
            {/* COLUMN 1 (Left 7 Cols): Featured Next Scale */}
            <div className="lg:col-span-7 flex flex-col gap-4">
              
              <div className="flex items-center justify-between px-1 gap-2">
                <div className="flex items-center min-w-0">
                  <span className="text-xs font-bold uppercase tracking-wider text-gray-400 truncate">
                    PRÓXIMA ESCALA {currentFeaturedScale ? `• ${getDateLabel(currentFeaturedScale.date)}` : ''}
                  </span>
                </div>

                {/* Navigation arrows for multiple scales */}
                {nextScales.length > 1 && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-[10px] font-bold bg-blue-500/20 text-blue-400 px-2 py-0.5 rounded-full border border-blue-500/30">
                      {activeScaleIndex + 1} de {nextScales.length}
                    </span>
                    <button
                      onClick={() => {
                        setSwipeDirection(-1);
                        setActiveScaleIndex(prev => Math.max(0, prev - 1));
                      }}
                      disabled={activeScaleIndex === 0}
                      className="size-8 rounded-full bg-[#161a24] border border-white/10 flex items-center justify-center text-gray-400 hover:text-white disabled:opacity-30 disabled:hover:text-gray-400 transition-colors cursor-pointer"
                      title="Anterior"
                    >
                      <span className="material-symbols-outlined text-[18px]">chevron_left</span>
                    </button>
                    <button
                      onClick={() => {
                        setSwipeDirection(1);
                        setActiveScaleIndex(prev => Math.min(nextScales.length - 1, prev + 1));
                      }}
                      disabled={activeScaleIndex === nextScales.length - 1}
                      className="size-8 rounded-full bg-[#161a24] border border-white/10 flex items-center justify-center text-gray-400 hover:text-white disabled:opacity-30 disabled:hover:text-gray-400 transition-colors cursor-pointer"
                      title="Próxima"
                    >
                      <span className="material-symbols-outlined text-[18px]">chevron_right</span>
                    </button>
                  </div>
                )}
              </div>

              {loadingScales ? (
                <div className="flex justify-center py-16 bg-[#080d16]/90 rounded-3xl border border-white/[0.08] shadow-xl shadow-black/50">
                  <div className="animate-spin rounded-full h-8 w-8 border-t-2 border-b-2 border-blue-500"></div>
                </div>
              ) : !currentFeaturedScale ? (
                <div id="tour-featured-scale" className="relative overflow-hidden bg-gradient-to-br from-[#121824] via-[#101520] to-[#0d111a] rounded-3xl p-6 sm:p-10 flex flex-col items-center justify-center text-center gap-5 border border-white/10 shadow-2xl">
                  {/* Fundo decorativo sutil */}
                  <div className="absolute -right-8 -bottom-8 opacity-[0.03] pointer-events-none">
                    <span className="material-symbols-outlined text-[200px] text-blue-400">event_note</span>
                  </div>

                  <div className="size-16 sm:size-20 rounded-3xl bg-blue-500/10 border border-blue-500/20 text-blue-400 flex items-center justify-center shrink-0 shadow-inner">
                    <span className="material-symbols-outlined text-[36px] sm:text-[44px]">event_available</span>
                  </div>

                  <div className="flex flex-col gap-2 max-w-lg z-10">
                    <span className="text-[11px] font-black uppercase tracking-widest text-blue-400">
                      Escalação de Serviço
                    </span>
                    <h3 className="text-xl sm:text-2xl font-black text-white tracking-tight leading-snug">
                      Não há escalas programadas para você, <span className="text-blue-400">{displayName}</span>.
                    </h3>
                    <p className="text-xs sm:text-sm text-gray-400 leading-relaxed">
                      No momento você não possui nenhuma escala completa escalada. Por favor, <strong className="text-white">verifique as previsões de escalas</strong> para acompanhar os próximos compromissos e serviços agendados para a Banda de Música.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-3 mt-1 w-full sm:w-auto z-10">
                    <Link href="/admin/forecasts" className="w-full sm:w-auto">
                      <button className="w-full sm:w-auto flex items-center justify-center gap-2 px-5 py-3 rounded-2xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs sm:text-sm shadow-lg shadow-blue-600/30 transition-all active:scale-95">
                        <span className="material-symbols-outlined text-[18px]">calendar_clock</span>
                        <span>Verificar Previsões de Escalas</span>
                      </button>
                    </Link>
                    <Link href="/admin/scales" className="w-full sm:w-auto">
                      <button className="w-full sm:w-auto flex items-center justify-center gap-2 px-4 py-3 rounded-2xl bg-white/5 hover:bg-white/10 text-gray-300 hover:text-white font-semibold text-xs sm:text-sm border border-white/10 transition-all">
                        <span className="material-symbols-outlined text-[18px]">calendar_month</span>
                        <span>Ver Escalas Gerais</span>
                      </button>
                    </Link>
                  </div>
                </div>
              ) : currentFeaturedScale.classification === 'folga' ? (
                /* Card de Folga */
                <div id="tour-featured-scale" className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-emerald-600 to-teal-700 shadow-xl border border-white/10 p-8 flex flex-col items-center justify-center text-center">
                  <div className="absolute -right-6 -top-6 opacity-15 pointer-events-none">
                    <span className="material-symbols-outlined text-[160px] text-white">weekend</span>
                  </div>
                  <div className="flex flex-col items-center gap-3 z-10 text-white">
                    <span className="material-symbols-outlined text-[54px]">event_available</span>
                    <div className="flex flex-col gap-1">
                      <span className="text-xs font-black uppercase tracking-widest text-emerald-200">
                        {fmtDate(currentFeaturedScale.date)}
                      </span>
                      <h2 className="text-4xl font-black tracking-[0.2em] uppercase">Folga</h2>
                    </div>
                    <p className="text-sm font-medium text-emerald-100 mt-2">Nenhum serviço escalado para esta data</p>
                  </div>
                </div>
              ) : (
                /* Card Principal da Escala Ativa (Opção 2 - Military Dark Clean) */
                (() => {
                  const isCurrentScaleEscalado = isUserInScale(currentFeaturedScale, user?.uid);

                  return (
                    <div 
                      id="tour-featured-scale"
                      onTouchStart={handleTouchStart}
                      onTouchEnd={handleTouchEnd}
                      className={`relative rounded-3xl bg-[#0b101b]/95 p-5 sm:p-7 shadow-2xl flex flex-col gap-5 sm:gap-6 backdrop-blur-2xl touch-pan-y overflow-hidden select-none transition-all ${
                        isCurrentScaleEscalado
                          ? 'border-2 border-blue-500/80 shadow-xl shadow-blue-500/15 ring-2 ring-blue-500/20'
                          : 'border border-white/[0.08]'
                      }`}
                    >
                      <AnimatePresence mode="wait" initial={false}>
                        <motion.div
                          key={currentFeaturedScale.id || activeScaleIndex}
                          initial={{ opacity: 0, x: swipeDirection > 0 ? 30 : swipeDirection < 0 ? -30 : 0 }}
                          animate={{ opacity: 1, x: 0 }}
                          exit={{ opacity: 0, x: swipeDirection > 0 ? -30 : swipeDirection < 0 ? 30 : 0 }}
                          transition={{ duration: 0.18, ease: "easeOut" }}
                          className="flex flex-col gap-5 sm:gap-6"
                        >
                          {/* Banner Chamativo: VOCÊ ESTÁ NESSA ESCALA! */}
                          {isCurrentScaleEscalado && (
                            <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 text-white p-3.5 sm:p-4 flex items-center gap-3 shadow-xl shadow-blue-600/30 border border-blue-400/40">
                              <div className="size-10 sm:size-11 rounded-xl bg-white/20 backdrop-blur-md flex items-center justify-center shrink-0 border border-white/30 shadow-inner">
                                <span className="material-symbols-outlined text-[22px] sm:text-[26px] text-white">person_check</span>
                              </div>
                              <div className="flex flex-col flex-1 min-w-0 gap-1">
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                  <span className="text-[10px] font-black uppercase tracking-wider text-blue-100/90 leading-none">
                                    Aviso de Escalação
                                  </span>
                                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white/20 text-[10px] font-black uppercase tracking-wider backdrop-blur-md border border-white/35 shadow-sm shrink-0">
                                    <span className="material-symbols-outlined text-[13px] text-emerald-300">verified</span>
                                    <span>Escalado</span>
                                  </span>
                                </div>
                                <h4 className="text-[13px] sm:text-base font-black tracking-tight text-white leading-snug">
                                  VOCÊ ESTÁ NESSA ESCALA!
                                </h4>
                              </div>
                            </div>
                          )}
                  
                  {/* Header do Card */}
                  <div className="flex flex-col gap-3">
                    {/* Badge de formato do evento */}
                    <div className="flex items-center justify-between gap-2">
                      <span className={`inline-flex items-center max-w-full rounded-full px-3 py-1 text-[11px] font-black border ${getFormatColors(currentFeaturedScale.format).bg} ${getFormatColors(currentFeaturedScale.format).text} ${getFormatColors(currentFeaturedScale.format).border}`}>
                        <span className="truncate">{currentFeaturedScale.format || 'Evento'}</span>
                      </span>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <h3 className="text-xl sm:text-2xl font-black text-white tracking-tight leading-snug">
                        {(() => {
                          try {
                            const normDate = normalizeDateToYMD(currentFeaturedScale.date);
                            const dateObj = new Date(`${normDate}T12:00:00`);
                            const weekday = new Intl.DateTimeFormat('pt-BR', { weekday: 'long' }).format(dateObj);
                            const day = new Intl.DateTimeFormat('pt-BR', { day: '2-digit' }).format(dateObj);
                            const month = new Intl.DateTimeFormat('pt-BR', { month: 'long' }).format(dateObj);
                            const capWeekday = weekday.charAt(0).toUpperCase() + weekday.slice(1);
                            const capMonth = month.charAt(0).toUpperCase() + month.slice(1);
                            
                            return (
                              <>
                                <span>{capWeekday}, {day}</span>{' '}
                                <span className="text-slate-400">de {capMonth}</span>
                              </>
                            );
                          } catch {
                            return fmtDate(currentFeaturedScale.date);
                          }
                        })()}
                      </h3>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-400 font-medium">
                        <span className="text-white font-semibold">{currentFeaturedScale.title}</span>
                        <span className="text-slate-600">•</span>
                        <span className="text-blue-400 font-bold whitespace-nowrap">
                          {currentFeaturedScale.startTime || currentFeaturedScale.departureTime}
                          {currentFeaturedScale.endTime ? ` às ${currentFeaturedScale.endTime}` : ''}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Informações detalhadas em linhas elegantes com micro-cards */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 py-4 border-y border-white/[0.06]">
                    {(() => {
                      const chief = currentFeaturedScale.serviceChief;
                      const chiefName = typeof chief === 'object' && chief !== null
                        ? `${chief.rank || ''} ${chief.war_name || chief.name || ''}`.trim()
                        : typeof chief === 'string' ? chief : '';
                      
                      if (!chiefName) return null;

                      return (
                        <div className="flex flex-col">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Chefe do Serviço</span>
                          <span className="text-sm font-semibold text-slate-200 mt-0.5 truncate">
                            {chiefName}
                          </span>
                        </div>
                      );
                    })()}
                    
                    <div className="flex flex-col">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Uniforme</span>
                      <span className="text-sm font-semibold text-slate-200 mt-0.5 truncate">
                        {currentFeaturedScale.uniform || 'A definir'}
                      </span>
                    </div>

                    <div className="flex flex-col sm:col-span-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Local do Evento</span>
                      <div className="flex items-center gap-1.5 text-slate-200 mt-0.5">
                        <span className="material-symbols-outlined text-[18px] text-blue-400">location_on</span>
                        <span className="text-sm font-semibold truncate">{currentFeaturedScale.location || 'Banda de Música PMPR'}</span>
                      </div>
                    </div>
                  </div>

                  {/* Badges e Ações */}
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div className="flex items-center gap-2">
                      {currentFeaturedScale.musicians?.length > 0 && (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-white/[0.04] text-slate-300 border border-white/[0.08]">
                          <span className="material-symbols-outlined text-[16px]">groups</span>
                          {currentFeaturedScale.musicians.length} no efetivo
                        </span>
                      )}
                    </div>

                    {/* Botões de Ação com Estilo Clean Moderno */}
                    <div id="tour-scale-actions" className="flex items-center gap-2 w-full sm:w-auto">
                      <button 
                        onClick={(e) => {
                          e.preventDefault();
                          generateScalePDF(currentFeaturedScale);
                        }}
                        title="Baixar PDF Oficial"
                        className="flex items-center justify-center gap-1 px-3.5 py-2.5 rounded-xl bg-red-500/10 text-red-400 hover:bg-red-500/20 border border-red-500/20 transition-all font-bold text-xs shrink-0 shadow-sm cursor-pointer"
                      >
                        <span className="material-symbols-outlined text-[18px]">download</span>
                        <span>PDF</span>
                      </button>

                      <Link href={`/scales/${currentFeaturedScale.id}`} className="flex-1 sm:flex-none min-w-0">
                        <button className="w-full flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs shadow-lg shadow-blue-900/50 border border-blue-400/30 transition-all active:scale-95 truncate cursor-pointer">
                          <span className="truncate">Visualizar Escala Completa</span>
                          <span className="material-symbols-outlined text-[16px] shrink-0">arrow_forward</span>
                        </button>
                      </Link>
                    </div>
                  </div>
                </motion.div>
              </AnimatePresence>

                  {/* Carrossel Dots se houver mais de uma escala */}
                  {nextScales.length > 1 && (
                    <div className="flex flex-col items-center justify-center gap-1.5 pt-2 border-t border-white/[0.04]">
                      <div className="flex items-center justify-center gap-1.5">
                        {nextScales.map((_, idx) => (
                          <button
                            key={idx}
                            onClick={() => {
                              setSwipeDirection(idx > activeScaleIndex ? 1 : -1);
                              setActiveScaleIndex(idx);
                            }}
                            className={`size-2 rounded-full transition-all cursor-pointer ${
                              idx === activeScaleIndex ? 'w-6 bg-blue-500' : 'bg-white/20 hover:bg-white/40'
                            }`}
                          />
                        ))}
                      </div>
                      <span className="sm:hidden text-[10px] text-slate-500 font-medium flex items-center gap-1">
                        <span className="material-symbols-outlined text-[12px]">swipe</span>
                        Deslize para o lado para alternar escalas
                      </span>
                    </div>
                  )}
                </div>
                  );
                })()
              )}
            </div>

            {/* COLUMN 2 (Right 5 Cols): Upcoming Scales Cards (Átrio style) */}
            <div id="tour-upcoming-scales" className="lg:col-span-5 flex flex-col gap-4">
              
              {/* Header with Filter Pills */}
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-bold uppercase tracking-widest text-slate-400">
                  PRÓXIMAS ESCALAS
                </span>

                <div className="flex items-center p-1 rounded-xl bg-[#0b101b] border border-white/[0.08]">
                  <button
                    onClick={() => setListFilter('todas')}
                    className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                      listFilter === 'todas'
                        ? 'bg-white/[0.08] text-white shadow-sm'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Todas
                  </button>
                  <button
                    onClick={() => setListFilter('pendentes')}
                    className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                      listFilter === 'pendentes'
                        ? 'bg-white/[0.08] text-white shadow-sm'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Pendentes
                  </button>
                </div>
              </div>

              {/* Stacked Cards List com Micro-Cards de Data (Opção 2 - Military Dark Clean) */}
              <div className="flex flex-col gap-2.5">
                {filteredNextScales.length === 0 ? (
                  <div className="bg-[#0b101b]/90 rounded-2xl p-6 text-center text-slate-400 text-xs border border-white/[0.06] font-medium flex flex-col items-center gap-2">
                    <span className="material-symbols-outlined text-slate-600 text-[26px]">event_busy</span>
                    <span>
                      {listFilter === 'pendentes'
                        ? 'Nenhuma escala com pendência de ciência.'
                        : `Não há escalas programadas para você, ${firstName}. Verifique as previsões de escalas.`}
                    </span>
                    {listFilter !== 'pendentes' && (
                      <Link href="/admin/forecasts" className="text-blue-400 hover:text-blue-300 font-bold text-xs flex items-center gap-1 mt-1">
                        <span className="material-symbols-outlined text-[14px]">calendar_clock</span>
                        <span>Ver Previsões de Escalas</span>
                      </Link>
                    )}
                  </div>
                ) : (
                  filteredNextScales.slice(0, 5).map((scale: any) => {
                    const { dayOfWeek, dateFormatted } = formatBadgeDate(scale.date);
                    const isConfirmed = viewedScales[scale.id]?.confirmed;
                    const isFolga = scale.classification === 'folga';
                    const isUserEscalado = isUserInScale(scale, user?.uid);

                    return (
                      <div
                        key={scale.id}
                        className={`bg-[#0b101b]/90 hover:bg-[#101524] rounded-2xl p-3.5 sm:p-4 transition-all duration-200 flex items-center justify-between gap-3 sm:gap-4 group shadow-md ${
                          isUserEscalado && !isFolga
                            ? 'border border-blue-500/50 shadow-blue-500/5'
                            : 'border border-white/[0.08] hover:border-blue-500/40'
                        }`}
                      >
                        {/* Micro-Card Date badge */}
                        <div className="flex flex-col items-center justify-center size-13 rounded-2xl bg-white/[0.04] border border-white/[0.08] shrink-0 shadow-inner group-hover:border-blue-500/30 transition-colors">
                          <span className="text-[10px] font-black uppercase text-blue-400 tracking-wider">
                            {dayOfWeek}
                          </span>
                          <span className="text-sm font-black text-white leading-tight">
                            {dateFormatted}
                          </span>
                        </div>

                        {/* Middle info */}
                        <div className="flex flex-col flex-1 min-w-0">
                          <div className="flex items-center gap-2 min-w-0">
                            <h4 className="text-sm font-bold text-white truncate group-hover:text-blue-400 transition-colors">
                              {isFolga ? 'Folga' : scale.title}
                            </h4>
                            {!isFolga && isUserEscalado && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-blue-500/20 text-blue-300 border border-blue-500/30 shrink-0">
                                <span className="material-symbols-outlined text-[11px]">person_check</span>
                                Escalado
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-slate-400 truncate mt-0.5">
                            {isFolga ? 'Sem serviço escalado' : `${scale.format || 'Evento'} • ${scale.startTime || scale.departureTime || 'Horário a definir'}`}
                          </span>
                        </div>

                        {/* Botão Abrir */}
                        <div className="flex items-center gap-2 shrink-0">
                          <Link href={`/scales/${scale.id}`}>
                            <button className="px-3.5 py-1.5 rounded-xl bg-white/[0.04] hover:bg-blue-600 text-slate-300 hover:text-white text-xs font-bold transition-all border border-white/[0.08] hover:border-blue-500/50 shadow-sm active:scale-95 cursor-pointer">
                              Abrir
                            </button>
                          </Link>
                        </div>
                      </div>
                    );
                  })
                )}

                {/* Footer link to calendar */}
                <Link href="/calendar" className="mt-2 text-xs font-bold text-blue-400 hover:text-blue-300 flex items-center gap-1.5 self-start px-1 group">
                  <span>Ver o calendário completo</span>
                  <span className="material-symbols-outlined text-[16px] group-hover:translate-x-1 transition-transform">arrow_forward</span>
                </Link>
              </div>

              {/* Escalas Anteriores Timeline Recente (Desktop e Mobile) */}
              {historyScales.length > 0 && (
                <div className="flex flex-col gap-3 mt-6 pt-6 border-t border-white/5">
                  <span className="text-xs font-bold uppercase tracking-widest text-gray-400 px-1">
                    ÚLTIMAS ESCALAS REALIZADAS
                  </span>
                  <div className="flex flex-col gap-2.5">
                    {historyScales.slice(0, 3).map((scale: any) => {
                      const { dayOfWeek, dateFormatted } = formatBadgeDate(scale.date);
                      return (
                        <Link key={scale.id} href={`/scales/${scale.id}`}>
                          <div className="bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.06] hover:border-white/[0.12] rounded-2xl p-3 flex items-center justify-between gap-3 transition-colors shadow-sm">
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="text-xs font-bold text-gray-400">{dayOfWeek} {dateFormatted}</span>
                              <span className="text-xs font-medium text-gray-300 truncate">{scale.title}</span>
                            </div>
                            <span className="text-[11px] text-gray-500 font-bold shrink-0">Concluído</span>
                          </div>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              )}

            </div>

          </div>

          <div className="h-6"></div>
        </main>

      {/* Tutorial de Entrada Interativo */}
      <AppTutorialModal forceOpen={showTutorial} onClose={() => setShowTutorial(false)} />
    </div>
  );
}
