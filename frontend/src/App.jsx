import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, History, PackagePlus, X } from "lucide-react";
import TopBar from "./components/TopBar";
import InputPanel from "./components/InputPanel";
import HistoryPanel from "./components/HistoryPanel";
import ContainerViewport3D from "./components/ContainerViewport3D";
import InspectorPanel from "./components/InspectorPanel";
import BottomDock from "./components/BottomDock";
import AgentChatOverlay from "./components/AgentChatOverlay";
import {
  CONTAINER_SPECS,
  fetchPlans,
  fetchScenarios,
  optimizeCargo,
  revisePlan,
  sendAgentChat,
  submitPlanDecision,
} from "./services/api";

const INITIAL_CHAT_SESSION_ID = `chat-${Date.now()}`;

const FALLBACK_WELCOME = {
  reply:
    "Selamat datang di CargoLens. Anda dapat memulai dari workspace kosong, menambahkan barang manual, mengunggah file JSON/CSV, atau memilih skenario uji (S01-S05) di tab History.\n\nTulis kebutuhan muatan Anda atau pilih opsi cepat di bawah.",
  quick_replies: [
    "Muat Skenario S01 (Normal)",
    "Uji Skenario S02 (Overload)",
    "Upload File Barang",
    "Bantu Pilihkan Kontainer",
  ],
};

const MOBILE_TABS = [
  { id: "cargo", label: "Cargo" },
  { id: "history", label: "History" },
  { id: "metrics", label: "Metrics" },
  { id: "trace", label: "Trace" },
  { id: "chat", label: "Chat" },
];

export default function App() {
  const viewportRef = useRef(null);
  const initChatCalledRef = useRef(false);

  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth < 1024 : false
  );
  const [mobileTab, setMobileTab] = useState("cargo");
  const [leftTab, setLeftTab] = useState("cargo"); // "cargo" | "history"

  // Chat-first intake state
  const [chatMode, setChatMode] = useState("centered"); // "centered" | "active"
  const [desktopChatOpen, setDesktopChatOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState([]);
  const [chatQuickReplies, setChatQuickReplies] = useState(
    FALLBACK_WELCOME.quick_replies
  );
  const [chatSending, setChatSending] = useState(false);

  // History data (Supabase plans + S01-S05 scenarios)
  const [scenarios, setScenarios] = useState([]);
  const [scenariosLoading, setScenariosLoading] = useState(true);
  const [scenariosError, setScenariosError] = useState("");
  const [plansHistory, setPlansHistory] = useState([]);
  const [plansLoading, setPlansLoading] = useState(true);
  const [plansError, setPlansError] = useState("");

  // Active workspace (starts fresh & empty)
  const [containerType, setContainerType] = useState("20GP");
  const [items, setItems] = useState([]);
  const [rules, setRules] = useState({});
  const [plan, setPlan] = useState(null);
  const [activeTab, setActiveTab] = useState("metrics");
  const [isOptimizing, setIsOptimizing] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState("");

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 1023px)");
    const sync = () => setIsMobile(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const loadScenarios = useCallback(async () => {
    setScenariosLoading(true);
    setScenariosError("");
    try {
      const list = await fetchScenarios();
      setScenarios(list);
    } catch (err) {
      setScenariosError(err.message || "Gagal memuat skenario.");
    } finally {
      setScenariosLoading(false);
    }
  }, []);

  const loadPlansHistory = useCallback(async () => {
    setPlansLoading(true);
    setPlansError("");
    try {
      const list = await fetchPlans();
      setPlansHistory(list);
    } catch (err) {
      setPlansError(err.message || "Gagal memuat riwayat rencana.");
    } finally {
      setPlansLoading(false);
    }
  }, []);

  useEffect(() => {
    loadScenarios();
    loadPlansHistory();
  }, [loadScenarios, loadPlansHistory]);

  // Fetch opening intake message once
  useEffect(() => {
    if (initChatCalledRef.current) return;
    initChatCalledRef.current = true;
    (async () => {
      try {
        const resp = await sendAgentChat({
          session_id: INITIAL_CHAT_SESSION_ID,
          message: "__init__",
          history: [],
          container_type: "20GP",
        });
        setChatMessages([{ role: "assistant", content: resp.reply }]);
        setChatQuickReplies(resp.quick_replies || FALLBACK_WELCOME.quick_replies);
      } catch {
        setChatMessages([{ role: "assistant", content: FALLBACK_WELCOME.reply }]);
        setChatQuickReplies(FALLBACK_WELCOME.quick_replies);
      }
    })();
  }, []);

  const handleNewPlan = useCallback(() => {
    setContainerType("20GP");
    setItems([]);
    setRules({});
    setPlan(null);
    setErrorBanner("");
    setDesktopChatOpen(false);
    setLeftTab("cargo");
    setMobileTab("cargo");
    setActiveTab("metrics");
  }, []);

  const handleLoadScenario = useCallback((scenario) => {
    setContainerType(scenario.container_type || "20GP");
    setItems((scenario.items || []).map((item) => ({ ...item })));
    setRules(scenario.rules ? { ...scenario.rules } : {});
    setPlan(null);
    setErrorBanner("");
    setLeftTab("cargo");
    setMobileTab("cargo");
    setActiveTab("metrics");
  }, []);

  const handleLoadHistoryPlan = useCallback((savedPlan) => {
    const nextType = savedPlan.container_spec?.type || "20GP";
    setContainerType(nextType);
    setItems(
      Array.isArray(savedPlan.items)
        ? savedPlan.items.map((item) => ({ ...item }))
        : []
    );
    setRules(savedPlan.rules && typeof savedPlan.rules === "object" ? { ...savedPlan.rules } : {});
    setPlan(savedPlan);
    setErrorBanner("");
    setLeftTab("cargo");
    setMobileTab("cargo");
    setActiveTab("metrics");
  }, []);

  const handleItemsChange = useCallback((nextItems) => {
    setItems(nextItems);
    setPlan(null);
    setErrorBanner("");
  }, []);

  const handleContainerTypeChange = useCallback((nextType) => {
    setContainerType(nextType);
    setPlan(null);
    setErrorBanner("");
  }, []);

  const handleOptimize = useCallback(async () => {
    if (items.length === 0) return;
    setIsOptimizing(true);
    setErrorBanner("");
    try {
      const result = await optimizeCargo({
        container_type: containerType,
        items,
        rules,
      });
      setPlan(result);
      if (result.container_spec?.type) {
        setContainerType(result.container_spec.type);
      }
      setActiveTab("metrics");
      if (isMobile) setMobileTab("metrics");
      loadPlansHistory();
    } catch (err) {
      setErrorBanner(err.message || "Optimasi gagal dijalankan.");
    } finally {
      setIsOptimizing(false);
    }
  }, [containerType, items, rules, isMobile, loadPlansHistory]);

  const handleRevise = useCallback(
    async ({ plan_id, new_container_type, rule_overrides }) => {
      setActionLoading(true);
      setErrorBanner("");
      try {
        const result = await revisePlan({
          plan_id,
          new_container_type,
          rule_overrides,
        });
        setPlan(result);
        if (result.container_spec?.type) {
          setContainerType(result.container_spec.type);
        }
        setActiveTab("metrics");
        if (isMobile) setMobileTab("metrics");
        loadPlansHistory();
        return result;
      } catch (err) {
        setErrorBanner(err.message || "Revisi rencana gagal.");
        return null;
      } finally {
        setActionLoading(false);
      }
    },
    [isMobile, loadPlansHistory]
  );

  const handleDecision = useCallback(
    async (action, note) => {
      if (!plan?.plan_id) return;
      setActionLoading(true);
      setErrorBanner("");
      try {
        const result = await submitPlanDecision({
          plan_id: plan.plan_id,
          action,
          note,
        });
        setPlan((prev) =>
          prev
            ? {
                ...prev,
                status: result.status,
                note: result.note,
                decided_at: result.decided_at,
              }
            : prev
        );
        loadPlansHistory();
      } catch (err) {
        setErrorBanner(err.message || "Gagal menyimpan keputusan.");
      } finally {
        setActionLoading(false);
      }
    },
    [plan?.plan_id, loadPlansHistory]
  );

  const handleChatSend = useCallback(
    async (
      text,
      overrideItems = null,
      overrideContainer = null,
      overridePlanId = undefined
    ) => {
      const effectivePlanId =
        overridePlanId !== undefined ? overridePlanId : plan?.plan_id || null;
      const nextHistory = [...chatMessages, { role: "user", content: text }];
      setChatMessages(nextHistory);
      setChatSending(true);
      setErrorBanner("");

      try {
        const resp = await sendAgentChat({
          session_id: INITIAL_CHAT_SESSION_ID,
          message: text,
          history: nextHistory,
          current_items: overrideItems || (items.length > 0 ? items : null),
          container_type: overrideContainer || containerType,
          active_plan_id: effectivePlanId,
        });

        setChatMessages((prev) => [
          ...prev,
          { role: "assistant", content: resp.reply },
        ]);
        if (Array.isArray(resp.quick_replies)) {
          setChatQuickReplies(resp.quick_replies);
        }

        if (resp.optimization_result) {
          const opt = resp.optimization_result;
          setPlan(opt);
          if (Array.isArray(resp.selected_items)) {
            setItems(resp.selected_items.map((item) => ({ ...item })));
          }
          if (opt.container_spec?.type) {
            setContainerType(opt.container_spec.type);
          }
          setActiveTab("metrics");
          loadPlansHistory();
        }

        if (resp.revision_intent && effectivePlanId) {
          let revised = null;
          try {
            revised = await revisePlan({
              plan_id: effectivePlanId,
              new_container_type: resp.revision_intent.new_container_type,
              rule_overrides: resp.revision_intent.rule_overrides,
            });
          } catch (revErr) {
            const msg = String(revErr?.message || "");
            if (items.length > 0 && msg.toLowerCase().includes("tidak ditemukan")) {
              revised = await optimizeCargo({
                container_type:
                  resp.revision_intent.new_container_type || containerType,
                items,
                rules: {
                  ...rules,
                  ...(resp.revision_intent.rule_overrides || {}),
                },
              });
            } else {
              setChatMessages((prev) => [
                ...prev,
                {
                  role: "assistant",
                  content: `Revisi gagal dijalankan: ${msg}`,
                },
              ]);
            }
          }
          if (revised) {
            setPlan(revised);
            if (revised.container_spec?.type) {
              setContainerType(revised.container_spec.type);
            }
            setActiveTab("metrics");
            loadPlansHistory();
            const specType = revised.container_spec?.type || containerType;
            setChatMessages((prev) => [
              ...prev,
              {
                role: "assistant",
                content: `Revisi selesai (${revised.plan_id}) pada kontainer ${specType} dengan ${revised.placements.length} unit terpasang dan ${revised.risk_report.length} temuan risiko.`,
              },
            ]);
          }
        }

        if (resp.ready_to_visualize) {
          setChatMode("active");
          if (isMobile) {
            setMobileTab("metrics");
          } else {
            setDesktopChatOpen(true);
          }
        }
      } catch (err) {
        const errMsg = err.message || "Gagal menghubungi agen chat.";
        setChatMessages((prev) => [
          ...prev,
          { role: "assistant", content: errMsg },
        ]);
      } finally {
        setChatSending(false);
      }
    },
    [chatMessages, items, containerType, rules, plan?.plan_id, isMobile, loadPlansHistory]
  );

  const handleChatFileUpload = useCallback(
    (fileName, parsed) => {
      const uploadedItems = parsed.items;
      const nextContainer = parsed.containerType || containerType;
      setItems(uploadedItems);
      setContainerType(nextContainer);
      setPlan(null);
      handleChatSend(
        `Saya telah mengunggah file ${fileName} berisi ${uploadedItems.length} jenis barang. Tolong optimasi sekarang.`,
        uploadedItems,
        nextContainer,
        null
      );
    },
    [containerType, handleChatSend]
  );

  // Fresh workspace when skipping chat intake (do NOT auto-load S01)
  const handleSkipToCanvas = useCallback(() => {
    setChatMode("active");
    setDesktopChatOpen(false);
    setLeftTab("cargo");
    setMobileTab("cargo");
  }, []);

  const containerSpec = useMemo(
    () =>
      plan?.container_spec ||
      CONTAINER_SPECS[containerType] ||
      CONTAINER_SPECS["20GP"],
    [plan?.container_spec, containerType]
  );

  const placements = useMemo(() => plan?.placements || [], [plan?.placements]);

  const totalUnitsRequested = useMemo(
    () =>
      items.reduce(
        (sum, item) =>
          sum + (Number.isFinite(item.qty) && item.qty > 0 ? item.qty : 0),
        0
      ),
    [items]
  );

  const itemsById = useMemo(() => {
    const map = {};
    items.forEach((item) => {
      map[item.id] = item;
    });
    return map;
  }, [items]);

  const invalidItemIds = useMemo(() => {
    const ids = new Set();
    if (plan?.status === "validation_failed" && Array.isArray(plan.risk_report)) {
      plan.risk_report.forEach((entry) => {
        (entry.affected_items || []).forEach((id) => ids.add(id));
      });
    }
    return ids;
  }, [plan]);

  const isBusy = isOptimizing || actionLoading || chatSending;

  return (
    <div className="bento-app">
      <TopBar
        containerType={containerType}
        onContainerTypeChange={handleContainerTypeChange}
        plan={plan}
        onNewPlan={handleNewPlan}
        disabled={isBusy}
      />

      {errorBanner && (
        <div className="error-toast" role="alert">
          <div className="error-toast-left">
            <AlertCircle size={15} strokeWidth={1.9} />
            <span>{errorBanner}</span>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setErrorBanner("")}
            aria-label="Tutup pesan error"
          >
            <X size={14} strokeWidth={1.9} />
          </button>
        </div>
      )}

      {isMobile ? (
        /* Web Mobile Layout (< 1024px) */
        <main className="mobile-shell">
          <div className="mobile-stage-wrap">
            <ContainerViewport3D
              ref={viewportRef}
              containerSpec={containerSpec}
              placements={placements}
              itemsById={itemsById}
              cog={plan?.metrics?.cog || null}
            />
          </div>

          <nav className="mobile-tabs mobile-tabs--5" aria-label="Mobile panel switcher">
            {MOBILE_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`mobile-tab-pill ${
                  mobileTab === tab.id ? "mobile-tab-pill--active" : ""
                }`}
                onClick={() => setMobileTab(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          <div className="mobile-panel-body">
            {mobileTab === "cargo" && (
              <InputPanel
                containerSpec={containerSpec}
                items={items}
                onItemsChange={handleItemsChange}
                onImportContainerType={handleContainerTypeChange}
                invalidItemIds={invalidItemIds}
                onOptimize={handleOptimize}
                isOptimizing={isBusy}
                onOpenChat={() => setMobileTab("chat")}
                isMobile
              />
            )}
            {mobileTab === "history" && (
              <HistoryPanel
                plans={plansHistory}
                plansLoading={plansLoading}
                plansError={plansError}
                onReloadPlans={loadPlansHistory}
                onLoadPlan={handleLoadHistoryPlan}
                scenarios={scenarios}
                scenariosLoading={scenariosLoading}
                scenariosError={scenariosError}
                onReloadScenarios={loadScenarios}
                onLoadScenario={handleLoadScenario}
                disabled={isBusy}
              />
            )}
            {(mobileTab === "metrics" || mobileTab === "trace") && (
              <InspectorPanel
                plan={plan}
                totalUnitsRequested={totalUnitsRequested}
                activeTab={activeTab}
                onTabChange={setActiveTab}
                mobileView={mobileTab}
              />
            )}
            {mobileTab === "chat" && (
              <div className="mobile-chat-wrap">
                <AgentChatOverlay
                  mode="embedded"
                  isOpen
                  messages={chatMessages}
                  quickReplies={chatQuickReplies}
                  isSending={chatSending}
                  onSendMessage={handleChatSend}
                  onFileUploaded={handleChatFileUpload}
                />
              </div>
            )}
          </div>

          <BottomDock
            plan={plan}
            containerType={containerType}
            isBusy={isBusy}
            itemsCount={items.length}
            isMobile
            onOptimize={handleOptimize}
            onRevise={handleRevise}
            onDecision={handleDecision}
          />
        </main>
      ) : (
        /* Web Desktop 3-Column Bento Grid (>= 1024px) */
        <main className="desktop-bento-grid">
          <div className="bento-col-left">
            <section className="bento-card left-shell-card" aria-label="Cargo and history panel">
              <div className="left-tabs-wrap">
                <div className="segmented-tabs" role="tablist" aria-label="Left panel tabs">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={leftTab === "cargo"}
                    className={`seg-tab ${leftTab === "cargo" ? "seg-tab--active" : ""}`}
                    onClick={() => setLeftTab("cargo")}
                  >
                    <PackagePlus size={13} strokeWidth={1.8} />
                    <span>Cargo Input</span>
                    {items.length > 0 && (
                      <span className="seg-tab-badge mono">{items.length}</span>
                    )}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={leftTab === "history"}
                    className={`seg-tab ${leftTab === "history" ? "seg-tab--active" : ""}`}
                    onClick={() => setLeftTab("history")}
                  >
                    <History size={13} strokeWidth={1.8} />
                    <span>History</span>
                    <span className="seg-tab-badge mono">
                      {plansHistory.length + scenarios.length}
                    </span>
                  </button>
                </div>
              </div>

              {leftTab === "cargo" ? (
                <InputPanel
                  containerSpec={containerSpec}
                  items={items}
                  onItemsChange={handleItemsChange}
                  onImportContainerType={handleContainerTypeChange}
                  invalidItemIds={invalidItemIds}
                  onOptimize={handleOptimize}
                  isOptimizing={isBusy}
                  onOpenChat={() => setDesktopChatOpen(true)}
                  embedded
                />
              ) : (
                <HistoryPanel
                  plans={plansHistory}
                  plansLoading={plansLoading}
                  plansError={plansError}
                  onReloadPlans={loadPlansHistory}
                  onLoadPlan={handleLoadHistoryPlan}
                  scenarios={scenarios}
                  scenariosLoading={scenariosLoading}
                  scenariosError={scenariosError}
                  onReloadScenarios={loadScenarios}
                  onLoadScenario={handleLoadScenario}
                  disabled={isBusy}
                  embedded
                />
              )}
            </section>

            {chatMode === "active" && desktopChatOpen && (
              <AgentChatOverlay
                mode="drawer"
                isOpen={desktopChatOpen}
                onClose={() => setDesktopChatOpen(false)}
                messages={chatMessages}
                quickReplies={chatQuickReplies}
                isSending={chatSending}
                onSendMessage={handleChatSend}
                onFileUploaded={handleChatFileUpload}
              />
            )}
          </div>

          <div className="bento-col-center">
            <div className="desktop-stage-wrap">
              <ContainerViewport3D
                ref={viewportRef}
                containerSpec={containerSpec}
                placements={placements}
                itemsById={itemsById}
                cog={plan?.metrics?.cog || null}
              />
            </div>
            <BottomDock
              plan={plan}
              containerType={containerType}
              isBusy={isBusy}
              itemsCount={items.length}
              onOptimize={handleOptimize}
              onRevise={handleRevise}
              onDecision={handleDecision}
            />
          </div>

          <div className="bento-col-right">
            <InspectorPanel
              plan={plan}
              totalUnitsRequested={totalUnitsRequested}
              activeTab={activeTab}
              onTabChange={setActiveTab}
            />
          </div>
        </main>
      )}

      {/* Centered Chat-First Intake Overlay */}
      {chatMode === "centered" && (
        <AgentChatOverlay
          mode="centered"
          isOpen
          onSkipToCanvas={handleSkipToCanvas}
          messages={chatMessages}
          quickReplies={chatQuickReplies}
          isSending={chatSending}
          onSendMessage={handleChatSend}
          onFileUploaded={handleChatFileUpload}
        />
      )}
    </div>
  );
}
