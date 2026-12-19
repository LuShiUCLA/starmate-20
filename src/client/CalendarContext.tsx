import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import {
  createOfficialEventCalendarItem,
  makeOfficialEventCalendarId,
  makePlanStepCalendarId,
} from '../shared/calendar';
import {
  CalendarItem,
  KnowledgeBase,
  LiveResult,
  Locale,
  Plan,
  PlanStep,
  Resource,
  VerifiedLiveItem,
} from '../shared/types';

export type AddModalRequest =
  | { kind: 'plan_step'; plan: Plan; step: PlanStep }
  | { kind: 'resource'; resource: Resource }
  | { kind: 'manual'; defaultDate?: string; defaultTitle?: string };

export interface CalendarContextValue {
  items: readonly CalendarItem[];
  findItemById: (id: string) => CalendarItem | undefined;
  findPlanStepItem: (planId: string, stepKey: string) => CalendarItem | undefined;
  findOfficialEventItem: (
    resourceId: string,
    liveItem: VerifiedLiveItem,
  ) => CalendarItem | undefined;
  upsertItem: (item: CalendarItem) => void;
  deleteItem: (id: string) => void;
  openAddPlanStep: (plan: Plan, step: PlanStep) => void;
  openAddResource: (resource: Resource) => void;
  openAddManual: (defaultDate?: string, defaultTitle?: string) => void;
  addOfficialEvent: (
    result: Extract<LiveResult, { kind: 'found' }>,
    liveItem: VerifiedLiveItem,
  ) => CalendarItem | null;
  openItemOnCalendar: (id: string) => void;
  modalRequest: AddModalRequest | null;
  closeAddModal: () => void;
}

const noop = () => undefined;

const DEFAULT_CALENDAR_CONTEXT: CalendarContextValue = {
  items: [],
  findItemById: () => undefined,
  findPlanStepItem: () => undefined,
  findOfficialEventItem: () => undefined,
  upsertItem: noop,
  deleteItem: noop,
  openAddPlanStep: noop,
  openAddResource: noop,
  openAddManual: noop,
  addOfficialEvent: () => null,
  openItemOnCalendar: noop,
  modalRequest: null,
  closeAddModal: noop,
};

const CalendarContext = createContext<CalendarContextValue>(DEFAULT_CALENDAR_CONTEXT);

export interface CalendarProviderProps {
  items: readonly CalendarItem[];
  kb: KnowledgeBase | null;
  locale: Locale;
  onUpsertItem: (item: CalendarItem) => void;
  onDeleteItem: (id: string) => void;
  children?: React.ReactNode;
}

export const CalendarProvider: React.FC<CalendarProviderProps> = ({
  items,
  onUpsertItem,
  onDeleteItem,
  children,
}) => {
  const [modalRequest, setModalRequest] = useState<AddModalRequest | null>(null);

  const findItemById = useCallback(
    (id: string) => items.find((i) => i.id === id),
    [items],
  );

  const findPlanStepItem = useCallback(
    (planId: string, stepKey: string) => {
      const expectedId = makePlanStepCalendarId(planId, stepKey);
      return items.find((i) => i.id === expectedId);
    },
    [items],
  );

  const findOfficialEventItem = useCallback(
    (resourceId: string, liveItem: VerifiedLiveItem) => {
      if (liveItem.kind !== 'event' || !liveItem.date) return undefined;
      const expectedId = makeOfficialEventCalendarId(
        resourceId,
        liveItem.date,
        liveItem.start,
        liveItem.quote,
      );
      return items.find((i) => i.id === expectedId);
    },
    [items],
  );

  const openItemOnCalendar = useCallback((id: string) => {
    if (typeof window !== 'undefined') {
      window.location.hash = `#/calendar?item=${encodeURIComponent(id)}`;
    }
  }, []);

  const openAddPlanStep = useCallback(
    (plan: Plan, step: PlanStep) => {
      const existing = findPlanStepItem(plan.id, step.key);
      if (existing) {
        openItemOnCalendar(existing.id);
        return;
      }
      setModalRequest({ kind: 'plan_step', plan, step });
    },
    [findPlanStepItem, openItemOnCalendar],
  );

  const openAddResource = useCallback((resource: Resource) => {
    setModalRequest({ kind: 'resource', resource });
  }, []);

  const openAddManual = useCallback((defaultDate?: string, defaultTitle?: string) => {
    setModalRequest({ kind: 'manual', defaultDate, defaultTitle });
  }, []);

  const addOfficialEvent = useCallback(
    (result: Extract<LiveResult, { kind: 'found' }>, liveItem: VerifiedLiveItem) => {
      const existing = findOfficialEventItem(result.resourceId, liveItem);
      if (existing) {
        openItemOnCalendar(existing.id);
        return existing;
      }
      const created = createOfficialEventCalendarItem(result, liveItem, new Date());
      if (!created) return null;
      onUpsertItem(created);
      return created;
    },
    [findOfficialEventItem, onUpsertItem, openItemOnCalendar],
  );

  const closeAddModal = useCallback(() => {
    setModalRequest(null);
  }, []);

  const value = useMemo<CalendarContextValue>(
    () => ({
      items,
      findItemById,
      findPlanStepItem,
      findOfficialEventItem,
      upsertItem: onUpsertItem,
      deleteItem: onDeleteItem,
      openAddPlanStep,
      openAddResource,
      openAddManual,
      addOfficialEvent,
      openItemOnCalendar,
      modalRequest,
      closeAddModal,
    }),
    [
      items,
      findItemById,
      findPlanStepItem,
      findOfficialEventItem,
      onUpsertItem,
      onDeleteItem,
      openAddPlanStep,
      openAddResource,
      openAddManual,
      addOfficialEvent,
      openItemOnCalendar,
      modalRequest,
      closeAddModal,
    ],
  );

  return <CalendarContext.Provider value={value}>{children}</CalendarContext.Provider>;
};

export function useCalendar(): CalendarContextValue {
  return useContext(CalendarContext);
}
