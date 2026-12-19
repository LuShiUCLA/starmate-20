import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from '../client/TranslationContext';
import { t } from '../i18n';
import { todayNyYmd } from '../shared/calendar';
import { buildPlanHandoutData } from '../shared/handout';
import {
  MAX_SAVED_PLANS,
  togglePlanStepDone,
  translationRefForPlanStep,
} from '../shared/plan';
import {
  AgeBandId,
  AreaId,
  KnowledgeBase,
  Locale,
  pick,
  pickFixed,
  Plan,
  PlanHorizon,
  PlanRequest,
  PlanSchema,
  PlanStep,
  Profile,
  Role,
  SelectablePillar,
} from '../shared/types';
import { PrintableHandout } from '../components/handout/PrintableHandout';
import {
  CheckIcon,
  InfoIcon,
  PlusIcon,
  PrinterIcon,
  RefreshIcon,
  TrashIcon,
  XIcon,
} from '../components/Icons';
import { PillarIcon, PlanStepCard } from '../components/plan/PlanStepCard';
import { ModelText } from '../components/renderers/ModelText';
import { StarCharacter } from '../components/StarCharacter';

export interface PlanScreenProps {
  kb: KnowledgeBase;
  locale: Locale;
  role: Role;
  profile: Profile;
  plans: readonly Plan[];
  initialPillars?: readonly SelectablePillar[] | null;
  onUpdateProfile: (next: Profile) => void;
  onSavePlan: (plan: Plan) => void;
  onUpdatePlan: (plan: Plan) => void;
  onDeletePlan: (planId: string) => void;
}

const ALL_SELECTABLE_PILLARS: SelectablePillar[] = ['training', 'recreation', 'career'];

function formatShortDate(iso: string, locale: Locale): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  try {
    return new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }).format(d);
  } catch {
    return iso.slice(0, 10);
  }
}

function todayIsoDate(): string {
  return todayNyYmd(new Date());
}

function formatSlotHeading(horizon: PlanHorizon, slot: number, locale: Locale): string {
  if (horizon === '4_weeks') return t(locale, 'plan.slot_week', { n: slot });
  if (horizon === '12_months') return t(locale, 'plan.slot_month', { n: slot });
  return t(locale, 'plan.slot_age', { n: slot });
}

interface SlotGroup {
  slot: number;
  steps: PlanStep[];
}

function groupMainSteps(steps: readonly PlanStep[]): SlotGroup[] {
  const bySlot = new Map<number, PlanStep[]>();
  for (const step of steps) {
    if (step.pillar === 'foundation') continue;
    const list = bySlot.get(step.slot) ?? [];
    list.push(step);
    bySlot.set(step.slot, list);
  }
  return Array.from(bySlot.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([slot, slotSteps]) => ({ slot, steps: slotSteps }));
}

export const PlanScreen: React.FC<PlanScreenProps> = ({
  kb,
  locale,
  role,
  profile,
  plans,
  initialPillars = null,
  onUpdateProfile,
  onSavePlan,
  onUpdatePlan,
  onDeletePlan,
}) => {
  const { requestTranslationsNow } = useTranslations();

  const [selectedPillars, setSelectedPillars] = useState<SelectablePillar[]>(() =>
    initialPillars && initialPillars.length > 0 ? [...initialPillars] : [...ALL_SELECTABLE_PILLARS],
  );
  const [horizon, setHorizon] = useState<PlanHorizon>('4_weeks');
  const [interests, setInterests] = useState('');
  const [showProfilePicker, setShowProfilePicker] = useState(
    () => profile.area === null || profile.ageBand === null,
  );
  const [activePlanId, setActivePlanId] = useState<string | null>(() =>
    initialPillars && initialPillars.length > 0 ? null : plans[0]?.id ?? null,
  );
  const [formOpen, setFormOpen] = useState<boolean>(
    () => (initialPillars && initialPillars.length > 0) || plans.length === 0,
  );

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [srStatus, setSrStatus] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setSrStatus('');
  }, [locale]);

  // Sync preselected pillars when navigated from Chat's "Build a plan" offer
  useEffect(() => {
    if (initialPillars && initialPillars.length > 0) {
      setSelectedPillars([...initialPillars]);
      setFormOpen(true);
    }
  }, [initialPillars]);

  // If saved plans change (e.g. deleted active plan or cleared all data), adjust selection cleanly
  useEffect(() => {
    if (activePlanId && !plans.some((p) => p.id === activePlanId)) {
      const next = plans[0]?.id ?? null;
      setActivePlanId(next);
      if (!next) setFormOpen(true);
    }
  }, [plans, activePlanId]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const activePlan = useMemo(
    () => plans.find((p) => p.id === activePlanId) ?? null,
    [plans, activePlanId],
  );

  // Automatically prefetch verified F15 translations for all non-resource step titles when locale !== 'en'
  useEffect(() => {
    if (!activePlan || locale === 'en') return;
    const refs = Array.from(
      new Set(
        activePlan.steps
          .map((s) => translationRefForPlanStep(s.ref))
          .filter((r) => !r.startsWith('r:')),
      ),
    );
    if (refs.length > 0) {
      void requestTranslationsNow(refs, locale);
    }
  }, [activePlan, locale, requestTranslationsNow]);

  const selectablePillars = useMemo(
    () => kb.pillars.filter((p) => p.selectable),
    [kb.pillars],
  );

  const togglePillar = (pillarId: SelectablePillar) => {
    setSelectedPillars((prev) => {
      if (prev.includes(pillarId)) {
        if (prev.length === 1) return prev; // keep at least one selected
        return prev.filter((p) => p !== pillarId);
      }
      return [...prev, pillarId];
    });
  };

  const handleSelectArea = (areaId: AreaId) => {
    onUpdateProfile({ ...profile, area: areaId });
  };

  const handleSelectAgeBand = (bandId: AgeBandId) => {
    onUpdateProfile({ ...profile, ageBand: bandId });
  };

  const requestPlanFromServer = async (reqBody: PlanRequest) => {
    if (loading) return;
    if (!reqBody.profile.area || !reqBody.profile.ageBand) {
      setErrorMsg(t(locale, 'plan.missing_fields'));
      setShowProfilePicker(true);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setErrorMsg(null);
    setSrStatus(t(locale, 'plan.building_sr'));

    try {
      const resp = await fetch('/api/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reqBody),
        signal: controller.signal,
      });

      if (resp.status === 429) {
        setErrorMsg(t(locale, 'plan.rate_limited'));
        return;
      }

      if (!resp.ok) {
        setErrorMsg(t(locale, 'plan.error_message'));
        return;
      }

      const raw: unknown = await resp.json();
      const parsed = PlanSchema.safeParse(raw);
      if (!parsed.success) {
        setErrorMsg(t(locale, 'plan.error_message'));
        return;
      }

      const createdPlan = parsed.data;
      onSavePlan(createdPlan);
      setActivePlanId(createdPlan.id);
      setFormOpen(false);
      setSrStatus(t(locale, 'plan.ready_sr'));
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        setSrStatus(t(locale, 'chat.cancelled_sr'));
        return;
      }
      setErrorMsg(t(locale, 'plan.error_message'));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setLoading(false);
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const reqBody: PlanRequest = {
      pillars: selectedPillars,
      horizon,
      interests: interests.trim().slice(0, 200),
      profile: {
        ...profile,
        locale,
        role,
      },
    };
    void requestPlanFromServer(reqBody);
  };

  const handleBuildAgain = (saved: Plan) => {
    setSelectedPillars([...saved.request.pillars]);
    setHorizon(saved.request.horizon);
    setInterests(saved.request.interests);
    const reqBody: PlanRequest = {
      ...saved.request,
      profile: {
        ...saved.request.profile,
        locale,
        role,
      },
    };
    void requestPlanFromServer(reqBody);
  };

  const handleCancelBuild = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
    setSrStatus(t(locale, 'chat.cancelled_sr'));
  };

  const handleToggleStepDone = (stepKey: string) => {
    if (!activePlan) return;
    const updated = togglePlanStepDone(activePlan, stepKey);
    onUpdatePlan(updated);
  };

  const areaObj = kb.areas.find((a) => a.id === profile.area);
  const ageBandObj = kb.age_bands.find((b) => b.id === profile.ageBand);
  const areaLabel = areaObj ? pick(areaObj.label, locale) : '';
  const ageBandLabel = ageBandObj ? pick(ageBandObj.label, locale) : '';
  const needsAreaOrAge = profile.area === null || profile.ageBand === null;

  const mainGroups = useMemo(
    () => (activePlan ? groupMainSteps(activePlan.steps) : []),
    [activePlan],
  );
  const foundationSteps = useMemo(
    () => (activePlan ? activePlan.steps.filter((s) => s.pillar === 'foundation') : []),
    [activePlan],
  );
  const doneCount = useMemo(
    () => (activePlan ? activePlan.steps.filter((s) => s.done).length : 0),
    [activePlan],
  );

  const activeHorizonLabel = activePlan
    ? pick(
        kb.horizons.find((h) => h.id === activePlan.request.horizon)?.label ??
          kb.horizons[0].label,
        locale,
      )
    : '';
  const activeAreaLabel = activePlan
    ? pick(
        kb.areas.find((a) => a.id === activePlan.request.profile.area)?.label ??
          kb.areas[0].label,
        locale,
      )
    : '';
  const activeAgeBandLabel = activePlan
    ? pick(
        kb.age_bands.find((b) => b.id === activePlan.request.profile.ageBand)?.label ??
          kb.age_bands[0].label,
        locale,
      )
    : '';

  return (
    <div className="space-y-6">
      <div className="sm-sr-only" role="status" aria-live="polite">
        {srStatus}
      </div>

      {/* Screen header */}
      <header className="no-print flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <h1 className="m-0 text-2xl font-bold tracking-tight text-[var(--color-ink)] sm:text-3xl">
            {t(locale, 'plan.title')}
          </h1>
          <p className="sm-prose m-0 text-base text-[var(--color-muted)]">
            {t(locale, 'plan.subtitle')}
          </p>
        </div>

        {activePlan && !formOpen && (
          <button
            type="button"
            onClick={() => setFormOpen(true)}
            data-testid="plan-new-button"
            className="sm-btn-secondary inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold"
          >
            <PlusIcon size={16} />
            <span>{t(locale, 'plan.new_plan_button')}</span>
          </button>
        )}
      </header>

      {/* Saved plans strip (up to 5 plans) */}
      {plans.length > 0 && (
        <section
          aria-label={t(locale, 'plan.saved_heading')}
          className="no-print sm-card p-4 sm:p-5"
          data-testid="saved-plans-section"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="m-0 text-base font-bold text-[var(--color-ink)]">
              {t(locale, 'plan.saved_heading')} ({plans.length}/{MAX_SAVED_PLANS})
            </h2>
          </div>

          <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
            {plans.map((saved) => {
              const isSelected = saved.id === activePlanId;
              const hObj = kb.horizons.find((h) => h.id === saved.request.horizon);
              const aObj = kb.areas.find((a) => a.id === saved.request.profile.area);
              const bObj = kb.age_bands.find((b) => b.id === saved.request.profile.ageBand);
              const titleText = `${hObj ? pick(hObj.label, locale) : saved.request.horizon} · ${formatShortDate(saved.createdAt, locale)}`;
              const savedDone = saved.steps.filter((s) => s.done).length;
              const isConfirming = confirmDeleteId === saved.id;

              return (
                <li
                  key={saved.id}
                  data-saved-plan-id={saved.id}
                  className={`flex flex-col justify-between gap-3 rounded-2xl border p-3.5 ${
                    isSelected
                      ? 'border-[var(--color-primary)] bg-[var(--color-starmate-bubble)]'
                      : 'border-[var(--color-border)] bg-[var(--color-page)]'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="text-sm font-bold text-[var(--color-ink)]">{titleText}</div>
                    <div className="text-xs text-[var(--color-muted)]">
                      {[
                        aObj ? pick(aObj.label, locale) : null,
                        bObj ? pick(bObj.label, locale) : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                    <div className="text-xs text-[var(--color-muted)]">
                      {t(locale, 'plan.progress_label', {
                        done: savedDone,
                        total: saved.steps.length,
                      })}
                    </div>
                  </div>

                  {isConfirming ? (
                    <div className="space-y-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-card)] p-2.5">
                      <p className="m-0 text-xs font-medium text-[var(--color-ink)]">
                        {t(locale, 'plan.saved_delete_confirm')}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            onDeletePlan(saved.id);
                            setConfirmDeleteId(null);
                          }}
                          data-testid={`saved-plan-confirm-delete-${saved.id}`}
                          className="sm-btn-crisis inline-flex cursor-pointer items-center rounded-lg px-3 py-1.5 text-xs font-semibold"
                        >
                          {t(locale, 'plan.saved_delete_yes')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="sm-btn-secondary inline-flex cursor-pointer items-center rounded-lg px-3 py-1.5 text-xs font-semibold"
                        >
                          {t(locale, 'plan.saved_delete_cancel')}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setActivePlanId(saved.id);
                          setFormOpen(false);
                        }}
                        data-testid={`saved-plan-open-${saved.id}`}
                        className={`inline-flex min-h-[44px] cursor-pointer items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold ${
                          isSelected ? 'sm-btn-primary' : 'sm-btn-secondary'
                        }`}
                      >
                        {isSelected ? t(locale, 'plan.saved_active') : t(locale, 'plan.saved_open')}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleBuildAgain(saved)}
                        disabled={loading}
                        data-testid={`saved-plan-rebuild-${saved.id}`}
                        className="sm-btn-secondary inline-flex cursor-pointer items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold disabled:opacity-60"
                      >
                        <RefreshIcon size={14} />
                        <span>{t(locale, 'plan.saved_build_again')}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(saved.id)}
                        aria-label={`${t(locale, 'plan.saved_delete')} ${titleText}`}
                        data-testid={`saved-plan-delete-${saved.id}`}
                        className="sm-btn-secondary inline-flex cursor-pointer items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold"
                      >
                        <TrashIcon size={14} />
                        <span>{t(locale, 'plan.saved_delete')}</span>
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Request form */}
      {formOpen && (
        <section
          aria-label={t(locale, 'plan.title')}
          className="no-print sm-card p-5 sm:p-6"
          data-testid="plan-request-form"
        >
          <form onSubmit={handleSubmit} className="flex flex-col gap-6">
            {/* Pillars */}
            <fieldset className="m-0 border-0 p-0">
              <legend className="mb-1 text-base font-bold text-[var(--color-ink)]">
                {t(locale, 'plan.pillars_label')}
              </legend>
              <p className="mt-0 mb-3 text-sm text-[var(--color-muted)]">
                {t(locale, 'plan.pillars_hint')}
              </p>
              <div className="flex flex-wrap gap-2.5">
                {selectablePillars.map((pillar) => {
                  const id = pillar.id as SelectablePillar;
                  const active = selectedPillars.includes(id);
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => togglePillar(id)}
                      aria-pressed={active}
                      data-testid={`plan-pillar-${id}`}
                      className={`sm-chip inline-flex min-h-[44px] cursor-pointer items-center gap-2 border px-4 py-2 text-sm font-semibold sm-transition ${
                        active
                          ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-card)]'
                          : 'border-[var(--color-border)] bg-[var(--color-card)] text-[var(--color-ink)] hover:bg-[var(--color-starmate-bubble)]'
                      }`}
                    >
                      <PillarIcon pillar={id} size={16} />
                      <span>{pick(pillar.label, locale)}</span>
                      {active && <CheckIcon size={14} />}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {/* Horizon */}
            <fieldset className="m-0 border-0 p-0">
              <legend className="mb-3 text-base font-bold text-[var(--color-ink)]">
                {t(locale, 'plan.horizon_label')}
              </legend>
              <div className="flex flex-wrap gap-2.5">
                {kb.horizons.map((h) => {
                  const active = horizon === h.id;
                  return (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => setHorizon(h.id)}
                      aria-pressed={active}
                      data-testid={`plan-horizon-${h.id}`}
                      className={`sm-chip inline-flex min-h-[44px] cursor-pointer items-center gap-2 border px-4 py-2 text-sm font-semibold sm-transition ${
                        active
                          ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-card)]'
                          : 'border-[var(--color-border)] bg-[var(--color-card)] text-[var(--color-ink)] hover:bg-[var(--color-starmate-bubble)]'
                      }`}
                    >
                      <span>{pick(h.label, locale)}</span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {/* Area & age band (always shown if either is missing, collapsible summary if both set) */}
            {!needsAreaOrAge && !showProfilePicker ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--color-border)] bg-[var(--color-page)] px-4 py-3">
                <p className="m-0 text-sm font-medium text-[var(--color-ink)]">
                  {t(locale, 'plan.profile_summary', {
                    area: areaLabel,
                    ageBand: ageBandLabel,
                  })}
                </p>
                <button
                  type="button"
                  onClick={() => setShowProfilePicker(true)}
                  className="sm-btn-secondary inline-flex cursor-pointer items-center rounded-xl px-3.5 py-2 text-sm font-semibold"
                >
                  {t(locale, 'plan.change_profile')}
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-5 rounded-2xl border border-[var(--color-border)] bg-[var(--color-page)] p-4">
                {(profile.area === null || showProfilePicker) && (
                  <fieldset className="m-0 border-0 p-0">
                    <legend className="mb-2.5 text-sm font-bold text-[var(--color-ink)]">
                      {t(locale, 'plan.area_label')}
                    </legend>
                    <div className="flex flex-wrap gap-2">
                      {kb.areas.map((a) => {
                        const active = profile.area === a.id;
                        return (
                          <button
                            key={a.id}
                            type="button"
                            onClick={() => handleSelectArea(a.id)}
                            aria-pressed={active}
                            data-testid={`plan-area-${a.id}`}
                            className={`sm-chip inline-flex min-h-[44px] cursor-pointer items-center border px-3.5 py-2 text-sm font-medium sm-transition ${
                              active
                                ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-card)]'
                                : 'border-[var(--color-border)] bg-[var(--color-card)] text-[var(--color-ink)] hover:bg-[var(--color-starmate-bubble)]'
                            }`}
                          >
                            {pick(a.label, locale)}
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                )}

                {(profile.ageBand === null || showProfilePicker) && (
                  <fieldset className="m-0 border-0 p-0">
                    <legend className="mb-2.5 text-sm font-bold text-[var(--color-ink)]">
                      {t(locale, 'plan.age_band_label')}
                    </legend>
                    <div className="flex flex-wrap gap-2">
                      {kb.age_bands.map((b) => {
                        const active = profile.ageBand === b.id;
                        return (
                          <button
                            key={b.id}
                            type="button"
                            onClick={() => handleSelectAgeBand(b.id)}
                            aria-pressed={active}
                            data-testid={`plan-age-${b.id}`}
                            className={`sm-chip inline-flex min-h-[44px] cursor-pointer items-center border px-3.5 py-2 text-sm font-medium sm-transition ${
                              active
                                ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-card)]'
                                : 'border-[var(--color-border)] bg-[var(--color-card)] text-[var(--color-ink)] hover:bg-[var(--color-starmate-bubble)]'
                            }`}
                          >
                            {pick(b.label, locale)}
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                )}

                {!needsAreaOrAge && (
                  <div>
                    <button
                      type="button"
                      onClick={() => setShowProfilePicker(false)}
                      className="sm-btn-secondary inline-flex cursor-pointer items-center rounded-xl px-3.5 py-2 text-xs font-semibold"
                    >
                      {t(locale, 'plan.hide_profile')}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Interests (optional, max 200 chars + privacy_line) */}
            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-2">
                <label
                  htmlFor="plan-interests-input"
                  className="text-base font-bold text-[var(--color-ink)]"
                >
                  {t(locale, 'plan.interests_label')}
                </label>
                <span className="text-xs text-[var(--color-muted)]">
                  {t(locale, 'plan.interests_count', { count: interests.length, max: 200 })}
                </span>
              </div>
              <textarea
                id="plan-interests-input"
                value={interests}
                onChange={(e) => setInterests(e.target.value.slice(0, 200))}
                maxLength={200}
                rows={2}
                placeholder={t(locale, 'plan.interests_placeholder')}
                className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-card)] px-3.5 py-2.5 text-base text-[var(--color-ink)] placeholder:text-[var(--color-muted)]"
              />
              <p className="m-0 text-xs text-[var(--color-muted)]">
                {pickFixed(kb, 'privacy_line', locale)}
              </p>
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="rounded-xl border border-[var(--color-border)] bg-[var(--color-confirm-needed-bg)] px-4 py-3 text-sm font-medium text-[var(--color-confirm-needed-text)]"
              >
                {errorMsg}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={loading || needsAreaOrAge || selectedPillars.length === 0}
                data-testid="plan-submit-button"
                className="sm-btn-primary inline-flex cursor-pointer items-center gap-2 rounded-xl px-5 py-2.5 text-base font-semibold disabled:cursor-not-allowed disabled:opacity-60"
              >
                <span>{t(locale, 'plan.submit_button')}</span>
              </button>

              {activePlan && (
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="sm-btn-secondary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold"
                >
                  <XIcon size={15} />
                  <span>{t(locale, 'chat.cancel')}</span>
                </button>
              )}

              {needsAreaOrAge && (
                <p className="m-0 text-sm text-[var(--color-muted)]">
                  {t(locale, 'plan.missing_fields')}
                </p>
              )}
            </div>
          </form>
        </section>
      )}

      {/* Loading banner */}
      {loading && (
        <section
          aria-live="polite"
          className="no-print sm-card flex flex-wrap items-center justify-between gap-4 bg-[var(--color-starmate-bubble)] p-5"
          data-testid="plan-loading"
        >
          <div className="flex items-center gap-3.5">
            <StarCharacter expression="thinking" size={44} />
            <p className="m-0 text-base font-semibold text-[var(--color-ink)]">
              {t(locale, 'plan.building')}
            </p>
          </div>
          <button
            type="button"
            onClick={handleCancelBuild}
            className="sm-btn-secondary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold"
          >
            <XIcon size={15} />
            <span>{t(locale, 'chat.cancel')}</span>
          </button>
        </section>
      )}

      {/* Active Plan Board */}
      {activePlan && !loading && (
        <section
          aria-label={activeHorizonLabel}
          className="no-print space-y-6"
          data-testid="plan-board"
          data-plan-horizon={activePlan.request.horizon}
          data-plan-basic={activePlan.basic ? 'true' : 'false'}
        >
          {/* Plan summary card */}
          <div className="sm-card p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3.5">
                <StarCharacter expression="done" size={44} className="shrink-0" />
                <div className="space-y-1">
                  <h2 className="m-0 text-xl font-bold text-[var(--color-ink)] sm:text-2xl">
                    {activeHorizonLabel}
                  </h2>
                  <p className="m-0 text-sm text-[var(--color-muted)]">
                    {activeAreaLabel} · {activeAgeBandLabel} ·{' '}
                    {formatShortDate(activePlan.createdAt, locale)}
                  </p>
                  <p className="m-0 text-sm font-semibold text-[var(--color-confirmed-text)]">
                    {t(locale, 'plan.progress_label', {
                      done: doneCount,
                      total: activePlan.steps.length,
                    })}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {role === 'professional' && (
                  <button
                    type="button"
                    onClick={() => {
                      window.print();
                    }}
                    data-testid="plan-handout-button"
                    className="sm-btn-primary inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold"
                  >
                    <PrinterIcon size={16} />
                    <span>{t(locale, 'handout.button')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => window.print()}
                  data-testid="plan-print-button"
                  className="sm-btn-secondary inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold"
                >
                  <PrinterIcon size={16} />
                  <span>{t(locale, 'plan.print_button')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFormOpen((prev) => !prev)}
                  className="sm-btn-secondary inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold"
                >
                  <span>{t(locale, 'plan.edit_request')}</span>
                </button>
              </div>
            </div>

            {activePlan.basic && (
              <div
                data-testid="basic-plan-notice"
                className="mt-4 flex items-start gap-2.5 rounded-2xl border border-[var(--color-border)] bg-[var(--color-starmate-bubble)] px-4 py-3 text-sm text-[var(--color-ink)]"
              >
                <InfoIcon size={18} className="mt-0.5 shrink-0 text-[var(--color-primary)]" />
                <p className="sm-prose m-0">{pickFixed(kb, 'basic_plan_notice', locale)}</p>
              </div>
            )}

            {activePlan.intro && (
              <div className="mt-4">
                <ModelText value={activePlan.intro} kb={kb} locale={locale} role={role} />
              </div>
            )}
          </div>

          {/* Main pillar steps: vertical timeline for to_age_26, clean grouped sections for 4_weeks / 12_months */}
          {activePlan.request.horizon === 'to_age_26' ? (
            <div className="relative space-y-6 pl-6 sm:pl-8" data-testid="plan-age-timeline">
              <div
                aria-hidden="true"
                className="absolute top-2 bottom-2 left-2.5 w-0.5 bg-[var(--color-border)] sm:left-3"
              />
              {mainGroups.map((group) => (
                <section key={group.slot} className="relative space-y-3">
                  <div className="flex items-center gap-3">
                    <span
                      aria-hidden="true"
                      className="absolute -left-6 flex h-5 w-5 items-center justify-center rounded-full border-2 border-[var(--color-primary)] bg-[var(--color-card)] sm:-left-8"
                    />
                    <h3 className="m-0 text-lg font-bold text-[var(--color-ink)]">
                      {formatSlotHeading(activePlan.request.horizon, group.slot, locale)}
                    </h3>
                  </div>
                  <div className="space-y-3">
                    {group.steps.map((step) => (
                      <PlanStepCard
                        key={step.key}
                        step={step}
                        plan={activePlan}
                        kb={kb}
                        locale={locale}
                        role={role}
                        onToggleDone={handleToggleStepDone}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          ) : (
            <div className="space-y-6" data-testid="plan-slot-groups">
              {mainGroups.map((group) => (
                <section key={group.slot} className="space-y-3">
                  <h3 className="m-0 border-b border-[var(--color-border)] pb-1.5 text-lg font-bold text-[var(--color-ink)]">
                    {formatSlotHeading(activePlan.request.horizon, group.slot, locale)}
                  </h3>
                  <div className="space-y-3">
                    {group.steps.map((step) => (
                      <PlanStepCard
                        key={step.key}
                        step={step}
                        plan={activePlan}
                        kb={kb}
                        locale={locale}
                        role={role}
                        onToggleDone={handleToggleStepDone}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}

          {/* Foundations section (when present) */}
          {foundationSteps.length > 0 && (
            <section
              aria-label={t(locale, 'plan.foundations_heading')}
              className="space-y-3 rounded-2xl border border-[var(--color-border)] bg-[var(--color-starmate-bubble)] p-4 sm:p-5"
              data-testid="plan-foundations-section"
            >
              <div className="space-y-1">
                <h3 className="m-0 text-lg font-bold text-[var(--color-ink)]">
                  {t(locale, 'plan.foundations_heading')}
                </h3>
                <p className="sm-prose m-0 text-sm text-[var(--color-ink)]">
                  {pickFixed(kb, 'foundation_notice', locale)}
                </p>
              </div>
              <div className="space-y-3">
                {foundationSteps.map((step) => (
                  <PlanStepCard
                    key={step.key}
                    step={step}
                    plan={activePlan}
                    kb={kb}
                    locale={locale}
                    role={role}
                    onToggleDone={handleToggleStepDone}
                  />
                ))}
              </div>
            </section>
          )}
        </section>
      )}

      {/* Printable one-page plan / professional handout in the plan's language (Stage 5 #5, Stage 8 #4, RENDER-03) */}
      {activePlan && (
        <div className="print-only">
          <PrintableHandout
            data={buildPlanHandoutData({
              plan: activePlan,
              kb,
              preparedDate: todayIsoDate(),
            })}
            kb={kb}
          />
        </div>
      )}
    </div>
  );
};
