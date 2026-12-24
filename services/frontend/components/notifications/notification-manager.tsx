'use client';

import { StatusTag, type StatusDotTone } from '@/components/ui/status-dot';
import { eventLabel, humanize, JOB_STATUS_LABELS, labelFor, summarizeError } from '@/lib/labels';
import { fullDate, timeAgo } from '@/lib/time';
import { useConfirmDialog } from '@/components/confirm-dialog';
import { StatusAlert } from '@/components/ui/form-alert';
import { FormField } from '@/components/ui/form-field';
import { fieldSelectTriggerClassName, fieldTextAreaClassName } from '@/components/ui/form-styles';
import {
  conditionFieldLabels,
  conditionFieldOptions,
  conditionValueIsEmpty,
  eventTypeOptions,
  formatConditionValue,
  getConditionDefinition,
  getDefaultConditionValue,
  getDefaultOperator,
  getOperatorOptions,
  normalizeConditionValue,
  operatorLabels,
  parseConditionValue,
  type ConditionValue,
} from '@/components/notifications/condition-catalog';
import { ConditionValueControl } from '@/components/notifications/condition-value-control';
import { RowActionsMenu } from '@/components/ui/row-actions-menu';
import type {
  NotificationChannel,
  NotificationConditionGroup,
  NotificationConditionOption,
  NotificationConditionPredicate,
  NotificationDelivery,
  NotificationQueueJob,
  NotificationRule,
} from '@/lib/api';
import {
  createScopedNotificationChannel,
  createScopedNotificationRule,
  deleteScopedNotificationChannel,
  deleteScopedNotificationRule,
  listScopedNotificationChannels,
  listScopedNotificationConditionOptions,
  listScopedNotificationDeliveries,
  listScopedNotificationQueue,
  listScopedNotificationRules,
  retryScopedNotificationQueueJob,
  testScopedNotificationChannel,
  updateScopedNotificationChannel,
  updateScopedNotificationRule,
} from '@/lib/api';
import { deferEffect } from '@/lib/defer-effect';
import {
  Button,
  Card,
  ListBox,
  DetailSheet,
  ResourceList,
  Select,
  Spinner,
  Switch,
  Table,
  TextArea,
  useOverlayState,
} from '@/components/ui';
import {
  Add01Icon,
  Delete01Icon,
  Notification01Icon,
  Refresh01Icon,
  Setting07Icon,
} from 'hugeicons-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const channelTypeOptions: Array<{ value: NotificationChannel['type']; label: string }> = [
  { value: 'discord', label: 'Discord' },
  { value: 'slack', label: 'Slack' },
  { value: 'teams', label: 'Teams' },
  { value: 'webhook', label: 'Webhook' },
  { value: 'email', label: 'Email' },
  { value: 'telegram', label: 'Telegram' },
];

const DELIVERY_PAGE_SIZE = 20;

const deliveryModeLabels: Record<'immediate' | 'digest', string> = {
  immediate: 'Immediate',
  digest: 'Summary',
};

const groupOpLabels: Record<'all' | 'any', string> = {
  all: 'Match all conditions',
  any: 'Match any condition',
};

const noopConditionLookup = () => {};

type NotificationManagerProps = {
  basePath: string;
  /** Used only when `showHeader` is set; host pages usually title the section already. */
  heading: string;
  description: string;
  canManage?: boolean;
  /** Render a heading card above the sections. Off by default to avoid repeating the page title. */
  showHeader?: boolean;
};

type ChannelFormState = {
  id?: string;
  name: string;
  type: NotificationChannel['type'];
  enabled: boolean;
  webhook_url: string;
  headers: string;
  smtp_host: string;
  smtp_port: string;
  smtp_username: string;
  smtp_password: string;
  smtp_from: string;
  to_addresses: string;
  smtp_tls: boolean;
  telegram_bot_token: string;
  telegram_chat_id: string;
};

type RuleFormState = {
  id?: string;
  name: string;
  enabled: boolean;
  channel_ids: string[];
  event_types: string[];
  delivery_mode: 'immediate' | 'digest';
  digest_window_minutes: string;
  op: 'all' | 'any';
  conditions: Array<{ id: string; field: string; operator: string; value: ConditionValue }>;
};

function emptyChannelForm(): ChannelFormState {
  return {
    name: '',
    type: 'webhook',
    enabled: true,
    webhook_url: '',
    headers: '',
    smtp_host: '',
    smtp_port: '587',
    smtp_username: '',
    smtp_password: '',
    smtp_from: '',
    to_addresses: '',
    smtp_tls: true,
    telegram_bot_token: '',
    telegram_chat_id: '',
  };
}

function emptyRuleForm(): RuleFormState {
  return {
    name: '',
    enabled: true,
    channel_ids: [],
    event_types: ['scan_complete'],
    delivery_mode: 'immediate',
    digest_window_minutes: '15',
    op: 'all',
    conditions: [createCondition('highest_cvss')],
  };
}

function createCondition(field = 'highest_cvss') {
  return {
    id: crypto.randomUUID(),
    field,
    operator: getDefaultOperator(field),
    value: getDefaultConditionValue(field),
  };
}

function decodeRuleConditions(group?: NotificationConditionGroup | null) {
  if (!group || !Array.isArray(group.conditions) || group.conditions.length === 0) {
    return emptyRuleForm().conditions;
  }
  return group.conditions.map((condition) => ({
    id: crypto.randomUUID(),
    field: condition.field,
    operator: condition.operator,
    value: Array.isArray(condition.value) ? condition.value.map(String) : String(condition.value),
  }));
}

function parseHeaders(rawHeaders: string) {
  const headers: Record<string, string> = {};
  for (const line of rawHeaders.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const [key, ...rest] = trimmed.split(':');
    if (!key || rest.length === 0) continue;
    headers[key.trim()] = rest.join(':').trim();
  }
  return headers;
}

function summarizeRule(rule: NotificationRule, channels: NotificationChannel[]) {
  const channelNames = rule.channel_ids
    .flatMap((channelId) => {
      const name = channels.find((channel) => channel.id === channelId)?.name;
      return name ? [name] : [];
    })
    .join(', ');
  const conditions =
    rule.conditions?.conditions
      ?.map(
        (condition) =>
          `${conditionFieldLabels[condition.field as keyof typeof conditionFieldLabels] ?? condition.field} ${operatorLabels[condition.operator] ?? condition.operator} ${formatConditionValue(condition.value)}`
      )
      .join(' · ') || 'No conditions';
  const events = rule.event_types.map(notificationEventLabel).join(', ') || 'No events';
  return `${events} · ${channelNames || 'No channels'} · ${conditions}`;
}

function channelTypeLabel(type: string) {
  return channelTypeOptions.find((option) => option.value === type)?.label ?? humanize(type);
}

function notificationEventLabel(event: string) {
  return eventTypeOptions.find((option) => option.value === event)?.label ?? eventLabel(event);
}

const DELIVERY_STATUS_LABELS: Record<string, string> = {
  ...JOB_STATUS_LABELS,
  leased: 'Sending',
};

function deliveryStatusLabel(status: string) {
  return labelFor(DELIVERY_STATUS_LABELS, status);
}

function deliveryTone(status: string): StatusDotTone {
  switch (status) {
    case 'delivered':
    case 'sent':
    case 'success':
      return 'success';
    case 'dead_letter':
    case 'failed':
    case 'error':
      return 'danger';
    case 'pending':
    case 'leased':
    case 'retrying':
      return 'accent';
    default:
      return 'neutral';
  }
}

export function NotificationManager({
  basePath,
  heading,
  description,
  canManage = true,
  showHeader = false,
}: NotificationManagerProps) {
  const [channels, setChannels] = useState<NotificationChannel[]>([]);
  const [rules, setRules] = useState<NotificationRule[]>([]);
  const [deliveries, setDeliveries] = useState<NotificationDelivery[]>([]);
  const [deliveriesHasMore, setDeliveriesHasMore] = useState(false);
  const [deliveriesLoadingMore, setDeliveriesLoadingMore] = useState(false);
  const [queueJobs, setQueueJobs] = useState<NotificationQueueJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [channelForm, setChannelForm] = useState<ChannelFormState>(() => emptyChannelForm());
  const [ruleForm, setRuleForm] = useState<RuleFormState>(() => emptyRuleForm());
  const [conditionOptions, setConditionOptions] = useState<
    Record<string, NotificationConditionOption[]>
  >({});
  const [conditionOptionLoading, setConditionOptionLoading] = useState<Record<string, boolean>>({});
  const conditionLookupRequest = useRef<Record<string, number>>({});
  const deliveryOffsetRef = useRef(0);
  const deliveriesLoadingRef = useRef(false);

  const channelModal = useOverlayState();
  const ruleModal = useOverlayState();
  const { confirm, dialog: confirmDialog } = useConfirmDialog();

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextChannels, nextRules, nextDeliveries, nextQueue] = await Promise.all([
        listScopedNotificationChannels(basePath),
        listScopedNotificationRules(basePath),
        listScopedNotificationDeliveries(basePath, DELIVERY_PAGE_SIZE),
        listScopedNotificationQueue(basePath, 20),
      ]);
      setChannels(nextChannels);
      setRules(nextRules);
      setDeliveries(nextDeliveries.data);
      setDeliveriesHasMore(nextDeliveries.has_more);
      deliveryOffsetRef.current = nextDeliveries.next_offset;
      setQueueJobs(nextQueue);
    } catch (loadError: unknown) {
      setError(loadError instanceof Error ? loadError.message : 'Failed to load notifications');
    } finally {
      setLoading(false);
    }
  }, [basePath]);

  useEffect(() => deferEffect(load), [load]);

  const loadMoreDeliveries = useCallback(async () => {
    if (!deliveriesHasMore || deliveriesLoadingRef.current) return;

    deliveriesLoadingRef.current = true;
    setDeliveriesLoadingMore(true);
    try {
      const nextPage = await listScopedNotificationDeliveries(
        basePath,
        DELIVERY_PAGE_SIZE,
        deliveryOffsetRef.current
      );
      setDeliveries((current) => {
        const existingIDs = new Set(current.map((delivery) => delivery.id));
        return [...current, ...nextPage.data.filter((delivery) => !existingIDs.has(delivery.id))];
      });
      setDeliveriesHasMore(nextPage.has_more);
      deliveryOffsetRef.current = nextPage.next_offset;
    } catch (loadError: unknown) {
      setError(loadError instanceof Error ? loadError.message : 'Failed to load more deliveries');
    } finally {
      setDeliveriesLoadingMore(false);
      requestAnimationFrame(() => {
        deliveriesLoadingRef.current = false;
      });
    }
  }, [basePath, deliveriesHasMore]);

  const loadConditionOptions = useCallback(
    async (field: string, query = '') => {
      const definition = getConditionDefinition(field);
      if (definition.kind !== 'dynamic' && definition.kind !== 'pattern') return;

      const requestID = (conditionLookupRequest.current[field] ?? 0) + 1;
      conditionLookupRequest.current[field] = requestID;
      setConditionOptionLoading((current) => ({ ...current, [field]: true }));
      try {
        const options = await listScopedNotificationConditionOptions(basePath, field, query);
        if (conditionLookupRequest.current[field] === requestID) {
          setConditionOptions((current) => ({ ...current, [field]: options }));
        }
      } catch {
        // Suggestions are an enhancement; a saved legacy value or a custom
        // pattern must remain editable when the lookup is unavailable.
      } finally {
        if (conditionLookupRequest.current[field] === requestID) {
          setConditionOptionLoading((current) => ({ ...current, [field]: false }));
        }
      }
    },
    [basePath]
  );

  const channelNames = useMemo(
    () => Object.fromEntries(channels.map((channel) => [channel.id, channel.name])),
    [channels]
  );
  const eventNames = useMemo(
    () => Object.fromEntries(eventTypeOptions.map((option) => [option.value, option.label])),
    []
  );
  const operatorNames = useMemo(() => Object.fromEntries(Object.entries(operatorLabels)), []);
  const conditionFieldNames = useMemo(
    () =>
      Object.fromEntries(
        conditionFieldOptions.map((field) => [field, conditionFieldLabels[field]])
      ),
    []
  );
  const conditionLookupHandlers = useMemo(
    () =>
      Object.fromEntries(
        conditionFieldOptions.map((field) => [
          field,
          (query: string) => {
            void loadConditionOptions(field, query);
          },
        ])
      ) as Record<string, (query: string) => void>,
    [loadConditionOptions]
  );

  function openCreateChannel() {
    if (!canManage) return;
    setChannelForm(emptyChannelForm());
    channelModal.open();
  }

  function openEditChannel(channel: NotificationChannel) {
    if (!canManage) return;
    setChannelForm({
      id: channel.id,
      name: channel.name,
      type: channel.type,
      enabled: channel.enabled,
      webhook_url: channel.config.webhook_url ?? '',
      headers: Object.entries(channel.config.headers ?? {})
        .map(([key, value]) => `${key}: ${value}`)
        .join('\n'),
      smtp_host: channel.config.smtp_host ?? '',
      smtp_port: String(channel.config.smtp_port ?? 587),
      smtp_username: channel.config.smtp_username ?? '',
      smtp_password: '',
      smtp_from: channel.config.smtp_from ?? '',
      to_addresses: (channel.config.to_addresses ?? []).join(', '),
      smtp_tls: Boolean(channel.config.smtp_tls),
      telegram_bot_token: '',
      telegram_chat_id: channel.config.telegram_chat_id ?? '',
    });
    channelModal.open();
  }

  function openCreateRule() {
    if (!canManage) return;
    setRuleForm(emptyRuleForm());
    ruleModal.open();
  }

  function openEditRule(rule: NotificationRule) {
    if (!canManage) return;
    setRuleForm({
      id: rule.id,
      name: rule.name,
      enabled: rule.enabled,
      channel_ids: rule.channel_ids,
      event_types: rule.event_types,
      delivery_mode: rule.delivery_mode,
      digest_window_minutes: String(rule.digest_window_minutes || 15),
      op: rule.conditions?.op ?? 'all',
      conditions: decodeRuleConditions(rule.conditions),
    });
    ruleModal.open();
  }

  async function handleSaveChannel(event: React.FormEvent) {
    event.preventDefault();
    if (!canManage) return;
    setFeedback(null);

    const payload: Partial<NotificationChannel> = {
      name: channelForm.name.trim(),
      type: channelForm.type,
      enabled: channelForm.enabled,
      config: {
        webhook_url: channelForm.webhook_url.trim() || undefined,
        headers: parseHeaders(channelForm.headers),
        smtp_host: channelForm.smtp_host.trim() || undefined,
        smtp_port: Number(channelForm.smtp_port) || undefined,
        smtp_username: channelForm.smtp_username.trim() || undefined,
        smtp_password: channelForm.smtp_password || undefined,
        smtp_from: channelForm.smtp_from.trim() || undefined,
        to_addresses: channelForm.to_addresses
          .split(',')
          .map((value) => value.trim())
          .filter(Boolean),
        smtp_tls: channelForm.smtp_tls,
        telegram_bot_token: channelForm.telegram_bot_token || undefined,
        telegram_chat_id: channelForm.telegram_chat_id.trim() || undefined,
      },
    };

    try {
      if (channelForm.id) {
        await updateScopedNotificationChannel(basePath, channelForm.id, payload);
        setFeedback({ type: 'success', text: 'Notification channel updated.' });
      } else {
        await createScopedNotificationChannel(basePath, payload);
        setFeedback({ type: 'success', text: 'Notification channel created.' });
      }
      channelModal.close();
      await load();
    } catch (saveError: unknown) {
      setFeedback({
        type: 'error',
        text:
          saveError instanceof Error ? saveError.message : 'Failed to save notification channel',
      });
    }
  }

  async function handleSaveRule(event: React.FormEvent) {
    event.preventDefault();
    if (!canManage) return;
    setFeedback(null);

    const payload: Partial<NotificationRule> = {
      name: ruleForm.name.trim(),
      enabled: ruleForm.enabled,
      channel_ids: ruleForm.channel_ids,
      event_types: ruleForm.event_types,
      delivery_mode: ruleForm.delivery_mode,
      digest_window_minutes:
        ruleForm.delivery_mode === 'digest' ? Number(ruleForm.digest_window_minutes) || 15 : 0,
      conditions: {
        op: ruleForm.op,
        conditions: ruleForm.conditions.flatMap<NotificationConditionPredicate>((condition) => {
          if (
            !condition.field.trim() ||
            !condition.operator.trim() ||
            conditionValueIsEmpty(condition.value)
          ) {
            return [];
          }
          return [
            {
              field: condition.field.trim(),
              operator: condition.operator.trim(),
              value: parseConditionValue(condition.field, condition.operator, condition.value),
            },
          ];
        }),
      },
    };

    try {
      if (ruleForm.id) {
        await updateScopedNotificationRule(basePath, ruleForm.id, payload);
        setFeedback({ type: 'success', text: 'Notification rule updated.' });
      } else {
        await createScopedNotificationRule(basePath, payload);
        setFeedback({ type: 'success', text: 'Notification rule created.' });
      }
      ruleModal.close();
      await load();
    } catch (saveError: unknown) {
      setFeedback({
        type: 'error',
        text: saveError instanceof Error ? saveError.message : 'Failed to save notification rule',
      });
    }
  }

  async function handleDeleteChannel(channel: NotificationChannel) {
    if (!canManage) return;
    const ok = await confirm({
      title: `Delete "${channel.name}"?`,
      message:
        'Associated rules will need to be updated manually if they still reference this channel.',
      confirmLabel: 'Delete',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      await deleteScopedNotificationChannel(basePath, channel.id);
      setFeedback({ type: 'success', text: `Deleted ${channel.name}.` });
      await load();
    } catch (deleteError: unknown) {
      setFeedback({
        type: 'error',
        text: deleteError instanceof Error ? deleteError.message : 'Failed to delete channel',
      });
    }
  }

  async function handleDeleteRule(rule: NotificationRule) {
    if (!canManage) return;
    const ok = await confirm({
      title: `Delete "${rule.name}"?`,
      message: 'Future matching events will stop creating deliveries for this rule.',
      confirmLabel: 'Delete',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      await deleteScopedNotificationRule(basePath, rule.id);
      setFeedback({ type: 'success', text: `Deleted ${rule.name}.` });
      await load();
    } catch (deleteError: unknown) {
      setFeedback({
        type: 'error',
        text: deleteError instanceof Error ? deleteError.message : 'Failed to delete rule',
      });
    }
  }

  async function handleTestChannel(channel: NotificationChannel) {
    if (!canManage) return;
    try {
      await testScopedNotificationChannel(basePath, channel.id, 'scan_complete');
      setFeedback({ type: 'success', text: `Sent test notification via ${channel.name}.` });
      await load();
    } catch (testError: unknown) {
      setFeedback({
        type: 'error',
        text: testError instanceof Error ? testError.message : 'Failed to send test notification',
      });
    }
  }

  async function handleRetryJob(job: NotificationQueueJob) {
    if (!canManage) return;
    try {
      await retryScopedNotificationQueueJob(basePath, job.id);
      setFeedback({ type: 'success', text: `Re-queued ${job.rule_name ?? 'notification job'}.` });
      await load();
    } catch (retryError: unknown) {
      setFeedback({
        type: 'error',
        text: retryError instanceof Error ? retryError.message : 'Failed to retry notification job',
      });
    }
  }

  return (
    <div className="space-y-4">
      {showHeader ? (
        <Card>
          <Card.Header>
            <Card.Title>{heading}</Card.Title>
            <Card.Description>{description}</Card.Description>
          </Card.Header>
        </Card>
      ) : null}

      {error ? (
        <StatusAlert status="danger" title="Notifications failed to load" description={error} />
      ) : null}

      {feedback ? (
        <StatusAlert
          status={feedback.type === 'success' ? 'success' : 'danger'}
          title={
            feedback.type === 'success' ? 'Notification updated' : 'Notification action failed'
          }
          description={feedback.text}
        />
      ) : null}

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <Card.Header className="flex flex-row items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <Card.Title>Channels</Card.Title>
              <Card.Description>Where notifications are delivered.</Card.Description>
            </div>
            <Button onPress={openCreateChannel} isDisabled={!canManage}>
              <Add01Icon size={15} />
              Add channel
            </Button>
          </Card.Header>
          <Card.Content>
            {channels.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                {loading ? 'Loading channels…' : 'No notification channels configured.'}
              </p>
            ) : (
              <ResourceList aria-label="Notification channels">
                {channels.map((channel) => (
                  <ResourceList.Item
                    key={channel.id}
                    title={channel.name}
                    description={channelTypeLabel(channel.type)}
                    meta={
                      <StatusTag tone={channel.enabled ? 'success' : 'muted'}>
                        {channel.enabled ? 'Enabled' : 'Disabled'}
                      </StatusTag>
                    }
                    actions={
                      canManage ? (
                        <RowActionsMenu
                          label={`Open actions for ${channel.name}`}
                          items={[
                            {
                              id: 'edit-channel',
                              label: 'Edit channel',
                              icon: <Setting07Icon size={14} />,
                              onAction: () => openEditChannel(channel),
                            },
                            {
                              id: 'test-channel',
                              label: 'Send test',
                              icon: <Notification01Icon size={14} />,
                              onAction: () => {
                                void handleTestChannel(channel);
                              },
                            },
                            {
                              id: 'delete-channel',
                              label: 'Delete channel',
                              icon: <Delete01Icon size={14} />,
                              variant: 'danger',
                              onAction: () => {
                                void handleDeleteChannel(channel);
                              },
                            },
                          ]}
                        />
                      ) : null
                    }
                  />
                ))}
              </ResourceList>
            )}
          </Card.Content>
        </Card>

        <Card>
          <Card.Header className="flex flex-row items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <Card.Title>Rules</Card.Title>
              <Card.Description>
                Match scan events and route them through selected channels.
              </Card.Description>
            </div>
            <Button onPress={openCreateRule} isDisabled={!canManage || channels.length === 0}>
              <Add01Icon size={15} />
              Add rule
            </Button>
          </Card.Header>
          <Card.Content>
            {rules.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                {loading
                  ? 'Loading rules…'
                  : channels.length === 0
                    ? 'Add a channel first, then create a rule that uses it.'
                    : 'No rules configured yet.'}
              </p>
            ) : (
              <ResourceList aria-label="Notification rules">
                {rules.map((rule) => {
                  const summary = summarizeRule(rule, channels);
                  return (
                    <ResourceList.Item
                      key={rule.id}
                      title={rule.name}
                      meta={
                        <>
                          <StatusTag tone={rule.enabled ? 'success' : 'muted'}>
                            {rule.enabled ? 'Enabled' : 'Disabled'}
                          </StatusTag>
                          <StatusTag>
                            {rule.delivery_mode === 'digest'
                              ? `Summary every ${rule.digest_window_minutes} min`
                              : 'Immediate'}
                          </StatusTag>
                        </>
                      }
                      actions={
                        canManage ? (
                          <RowActionsMenu
                            label={`Open actions for ${rule.name}`}
                            items={[
                              {
                                id: 'edit-rule',
                                label: 'Edit rule',
                                icon: <Setting07Icon size={14} />,
                                onAction: () => openEditRule(rule),
                              },
                              {
                                id: 'delete-rule',
                                label: 'Delete rule',
                                icon: <Delete01Icon size={14} />,
                                variant: 'danger',
                                onAction: () => {
                                  void handleDeleteRule(rule);
                                },
                              },
                            ]}
                          />
                        ) : null
                      }
                    >
                      <p className="line-clamp-2 text-xs text-muted-foreground" title={summary}>
                        {summary}
                      </p>
                    </ResourceList.Item>
                  );
                })}
              </ResourceList>
            )}
          </Card.Content>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <Card.Header>
            <Card.Title>Queue</Card.Title>
            <Card.Description>Recent notification jobs, retries, and failures.</Card.Description>
          </Card.Header>
          <Card.Content>
            {queueJobs.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                {loading ? 'Loading queue…' : 'No queued notifications yet.'}
              </p>
            ) : (
              <ResourceList aria-label="Notification queue jobs">
                {queueJobs.map((job) => {
                  const canRetry =
                    canManage && (job.status === 'dead_letter' || job.status === 'failed');
                  const errorSummary = summarizeError(job.last_error);
                  return (
                    <ResourceList.Item
                      key={job.id}
                      tone={job.status === 'dead_letter' ? 'danger' : 'default'}
                      title={job.rule_name ?? 'Deleted rule'}
                      description={
                        <>
                          {job.channel_name ?? channelNames[job.channel_id] ?? 'Deleted channel'}
                          {' · '}attempt {job.attempt_count} of {job.max_attempts}
                          {' · '}
                          <span title={fullDate(job.updated_at || job.created_at)}>
                            {timeAgo(job.updated_at || job.created_at)}
                          </span>
                        </>
                      }
                      meta={
                        <StatusTag tone={deliveryTone(job.status)}>
                          {deliveryStatusLabel(job.status)}
                        </StatusTag>
                      }
                      actions={
                        canRetry ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onPress={() => void handleRetryJob(job)}
                          >
                            <Refresh01Icon size={14} />
                            Retry
                          </Button>
                        ) : null
                      }
                    >
                      {errorSummary ? (
                        <details className="text-xs text-muted-foreground">
                          <summary className="cursor-pointer text-destructive">
                            {errorSummary}
                          </summary>
                          <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted p-2 font-mono">
                            {job.last_error}
                          </pre>
                        </details>
                      ) : null}
                    </ResourceList.Item>
                  );
                })}
              </ResourceList>
            )}
          </Card.Content>
        </Card>

        <Card className="gap-0 overflow-hidden pb-0">
          <Card.Header className="pb-4">
            <Card.Title>Deliveries</Card.Title>
            <Card.Description>
              Latest delivery attempts across all channels in this scope.
            </Card.Description>
          </Card.Header>
          <Table variant="secondary">
            <Table.Responsive>
              <Table.ScrollContainer className="max-h-[28rem] overflow-y-auto rounded-none border-x-0 border-b-0">
                <Table.Content aria-label="Notification deliveries">
                  <Table.Header className="sticky top-0 z-10 bg-card">
                    <Table.Column isRowHeader>Channel</Table.Column>
                    <Table.Column>Event</Table.Column>
                    <Table.Column>Status</Table.Column>
                    <Table.Column className="text-right">When</Table.Column>
                  </Table.Header>
                  <Table.Body
                    renderEmptyState={() => (
                      <div className="py-8 text-center text-sm text-muted-foreground">
                        {loading ? 'Loading deliveries…' : 'No delivery history yet.'}
                      </div>
                    )}
                  >
                    {deliveries.map((delivery) => {
                      const channelName =
                        delivery.channel_name ??
                        channelNames[delivery.channel_id] ??
                        'Deleted channel';
                      return (
                        <Table.Row key={delivery.id} id={delivery.id}>
                          <Table.Cell data-label="Channel">
                            <p className="max-w-48 truncate font-medium" title={channelName}>
                              {channelName}
                            </p>
                            {delivery.rule_name ? (
                              <p
                                className="max-w-48 truncate text-xs text-muted-foreground"
                                title={delivery.rule_name}
                              >
                                {delivery.rule_name}
                              </p>
                            ) : null}
                          </Table.Cell>
                          <Table.Cell data-label="Event" className="text-sm">
                            {notificationEventLabel(delivery.event)}
                          </Table.Cell>
                          <Table.Cell data-label="Status">
                            <span title={delivery.error || undefined}>
                              <StatusTag tone={deliveryTone(delivery.status)}>
                                {deliveryStatusLabel(delivery.status)}
                              </StatusTag>
                            </span>
                          </Table.Cell>
                          <Table.Cell
                            data-label="When"
                            className="whitespace-nowrap text-right text-xs text-muted-foreground"
                          >
                            <span title={fullDate(delivery.created_at)}>
                              {timeAgo(delivery.created_at)}
                            </span>
                          </Table.Cell>
                        </Table.Row>
                      );
                    })}
                    {deliveriesHasMore ? (
                      <Table.LoadMore
                        isLoading={deliveriesLoadingMore}
                        scrollOffset={0}
                        onLoadMore={() => void loadMoreDeliveries()}
                      >
                        <Table.LoadMoreContent>
                          <Spinner size="sm" />
                          <span className="text-sm">Loading more deliveries…</span>
                        </Table.LoadMoreContent>
                      </Table.LoadMore>
                    ) : null}
                  </Table.Body>
                </Table.Content>
              </Table.ScrollContainer>
            </Table.Responsive>
          </Table>
        </Card>
      </div>

      <DetailSheet state={channelModal}>
        <DetailSheet.Backdrop isDismissable={false}>
          <DetailSheet.Container size="lg">
            <DetailSheet.Dialog>
              <DetailSheet.Header>
                <DetailSheet.Heading>
                  {channelForm.id ? 'Edit notification channel' : 'Add notification channel'}
                </DetailSheet.Heading>
                <DetailSheet.CloseTrigger />
              </DetailSheet.Header>
              <DetailSheet.Body>
                <form
                  id="notification-channel-form"
                  onSubmit={handleSaveChannel}
                  className="space-y-4"
                >
                  <FormField
                    label="Channel name"
                    value={channelForm.name}
                    onChange={(event) =>
                      setChannelForm((current) => ({ ...current, name: event.target.value }))
                    }
                    placeholder="Production Slack alerts"
                    required
                  />
                  <div className="grid gap-4 md:grid-cols-2">
                    <Select
                      value={channelForm.type}
                      onChange={(value) =>
                        setChannelForm((current) => ({
                          ...current,
                          type: String(value) as NotificationChannel['type'],
                        }))
                      }
                      variant="secondary"
                    >
                      <Select.Trigger className={fieldSelectTriggerClassName}>
                        <Select.Value />
                        <Select.Indicator />
                      </Select.Trigger>
                      <Select.Popover>
                        <ListBox>
                          {channelTypeOptions.map((option) => (
                            <ListBox.Item key={option.value} id={option.value}>
                              {option.label}
                            </ListBox.Item>
                          ))}
                        </ListBox>
                      </Select.Popover>
                    </Select>
                    <div className="flex h-full items-center">
                      <Switch
                        isSelected={channelForm.enabled}
                        onChange={(enabled) =>
                          setChannelForm((current) => ({ ...current, enabled }))
                        }
                      >
                        <Switch.Content>
                          <Switch.Control>
                            <Switch.Thumb />
                          </Switch.Control>
                          Enabled
                        </Switch.Content>
                      </Switch>
                    </div>
                  </div>

                  {channelForm.type === 'webhook' ||
                  channelForm.type === 'discord' ||
                  channelForm.type === 'slack' ||
                  channelForm.type === 'teams' ? (
                    <>
                      <FormField
                        label="Webhook URL"
                        value={channelForm.webhook_url}
                        onChange={(event) =>
                          setChannelForm((current) => ({
                            ...current,
                            webhook_url: event.target.value,
                          }))
                        }
                        placeholder="https://hooks.slack.com/services/..."
                        required
                      />
                      <TextArea
                        aria-label="Headers"
                        className={fieldTextAreaClassName}
                        rows={4}
                        variant="secondary"
                        value={channelForm.headers}
                        onChange={(event) =>
                          setChannelForm((current) => ({ ...current, headers: event.target.value }))
                        }
                        placeholder={'Authorization: Bearer secret\nX-Env: production'}
                      />
                    </>
                  ) : null}

                  {channelForm.type === 'email' ? (
                    <div className="grid gap-4 md:grid-cols-2">
                      <FormField
                        label="SMTP host"
                        value={channelForm.smtp_host}
                        onChange={(event) =>
                          setChannelForm((current) => ({
                            ...current,
                            smtp_host: event.target.value,
                          }))
                        }
                        placeholder="smtp.postmarkapp.com"
                        required
                      />
                      <FormField
                        label="SMTP port"
                        value={channelForm.smtp_port}
                        onChange={(event) =>
                          setChannelForm((current) => ({
                            ...current,
                            smtp_port: event.target.value,
                          }))
                        }
                        placeholder="587"
                        required
                      />
                      <FormField
                        label="SMTP username"
                        value={channelForm.smtp_username}
                        onChange={(event) =>
                          setChannelForm((current) => ({
                            ...current,
                            smtp_username: event.target.value,
                          }))
                        }
                        placeholder="postmark-api-token"
                      />
                      <FormField
                        label="SMTP password"
                        type="password"
                        description={
                          channelForm.id ? 'Leave blank to keep the existing password.' : undefined
                        }
                        value={channelForm.smtp_password}
                        onChange={(event) =>
                          setChannelForm((current) => ({
                            ...current,
                            smtp_password: event.target.value,
                          }))
                        }
                        placeholder="smtp-password"
                      />
                      <FormField
                        label="From address"
                        value={channelForm.smtp_from}
                        onChange={(event) =>
                          setChannelForm((current) => ({
                            ...current,
                            smtp_from: event.target.value,
                          }))
                        }
                        placeholder="alerts@justscan.local"
                        required
                      />
                      <div className="flex h-full items-center">
                        <Switch
                          isSelected={channelForm.smtp_tls}
                          onChange={(smtp_tls) =>
                            setChannelForm((current) => ({ ...current, smtp_tls }))
                          }
                        >
                          <Switch.Content>
                            <Switch.Control>
                              <Switch.Thumb />
                            </Switch.Control>
                            Use TLS
                          </Switch.Content>
                        </Switch>
                      </div>
                      <div className="md:col-span-2">
                        <FormField
                          label="Recipients"
                          description="Comma-separated email addresses."
                          value={channelForm.to_addresses}
                          onChange={(event) =>
                            setChannelForm((current) => ({
                              ...current,
                              to_addresses: event.target.value,
                            }))
                          }
                          placeholder="secops@acme.io, platform@acme.io"
                          required
                        />
                      </div>
                    </div>
                  ) : null}

                  {channelForm.type === 'telegram' ? (
                    <div className="grid gap-4 md:grid-cols-2">
                      <FormField
                        label="Bot token"
                        type="password"
                        description={
                          channelForm.id ? 'Leave blank to keep the existing bot token.' : undefined
                        }
                        value={channelForm.telegram_bot_token}
                        onChange={(event) =>
                          setChannelForm((current) => ({
                            ...current,
                            telegram_bot_token: event.target.value,
                          }))
                        }
                        placeholder="123456789:AA..."
                        required={!channelForm.id}
                      />
                      <FormField
                        label="Chat ID"
                        value={channelForm.telegram_chat_id}
                        onChange={(event) =>
                          setChannelForm((current) => ({
                            ...current,
                            telegram_chat_id: event.target.value,
                          }))
                        }
                        placeholder="-1001234567890"
                        required
                      />
                    </div>
                  ) : null}
                </form>
              </DetailSheet.Body>
              <DetailSheet.Footer>
                <Button variant="secondary" onPress={channelModal.close}>
                  Cancel
                </Button>
                <Button type="submit" form="notification-channel-form">
                  Save channel
                </Button>
              </DetailSheet.Footer>
            </DetailSheet.Dialog>
          </DetailSheet.Container>
        </DetailSheet.Backdrop>
      </DetailSheet>

      <DetailSheet state={ruleModal}>
        <DetailSheet.Backdrop isDismissable={false}>
          <DetailSheet.Container size="xl">
            <DetailSheet.Dialog>
              <DetailSheet.Header>
                <DetailSheet.Heading>
                  {ruleForm.id ? 'Edit notification rule' : 'Add notification rule'}
                </DetailSheet.Heading>
                <DetailSheet.CloseTrigger />
              </DetailSheet.Header>
              <DetailSheet.Body>
                <form id="notification-rule-form" onSubmit={handleSaveRule} className="space-y-4">
                  <div className="grid gap-4 md:grid-cols-2">
                    <FormField
                      label="Rule name"
                      value={ruleForm.name}
                      onChange={(event) =>
                        setRuleForm((current) => ({ ...current, name: event.target.value }))
                      }
                      placeholder="Critical production findings"
                      required
                    />
                    <div className="flex h-full items-start pt-7">
                      <Switch
                        isSelected={ruleForm.enabled}
                        onChange={(enabled) => setRuleForm((current) => ({ ...current, enabled }))}
                      >
                        <Switch.Content>
                          <Switch.Control>
                            <Switch.Thumb />
                          </Switch.Control>
                          Enabled
                        </Switch.Content>
                      </Switch>
                    </div>
                  </div>

                  <div className="grid gap-4 md:grid-cols-3">
                    <Select
                      selectionMode="multiple"
                      value={ruleForm.channel_ids}
                      onChange={(value) =>
                        setRuleForm((current) => ({
                          ...current,
                          channel_ids: Array.isArray(value)
                            ? value.map(String)
                            : value == null
                              ? []
                              : [String(value)],
                        }))
                      }
                      variant="secondary"
                    >
                      <Select.Trigger className={fieldSelectTriggerClassName}>
                        <span
                          className={
                            ruleForm.channel_ids.length > 0
                              ? 'truncate'
                              : 'truncate text-muted-foreground'
                          }
                        >
                          {ruleForm.channel_ids.length > 0
                            ? ruleForm.channel_ids
                                .map((channelId) => channelNames[channelId] ?? channelId)
                                .join(', ')
                            : 'Select channels'}
                        </span>
                        <Select.Indicator />
                      </Select.Trigger>
                      <Select.Popover>
                        <ListBox selectionMode="multiple">
                          {channels.map((channel) => (
                            <ListBox.Item key={channel.id} id={channel.id} textValue={channel.name}>
                              {channel.name}
                              <ListBox.ItemIndicator />
                            </ListBox.Item>
                          ))}
                        </ListBox>
                      </Select.Popover>
                    </Select>

                    <Select
                      selectionMode="multiple"
                      value={ruleForm.event_types}
                      onChange={(value) =>
                        setRuleForm((current) => ({
                          ...current,
                          event_types: Array.isArray(value)
                            ? value.map(String)
                            : value == null
                              ? []
                              : [String(value)],
                        }))
                      }
                      variant="secondary"
                    >
                      <Select.Trigger className={fieldSelectTriggerClassName}>
                        <span
                          className={
                            ruleForm.event_types.length > 0
                              ? 'truncate'
                              : 'truncate text-muted-foreground'
                          }
                        >
                          {ruleForm.event_types.length > 0
                            ? ruleForm.event_types
                                .map((eventType) => eventNames[eventType] ?? eventType)
                                .join(', ')
                            : 'Select events'}
                        </span>
                        <Select.Indicator />
                      </Select.Trigger>
                      <Select.Popover>
                        <ListBox selectionMode="multiple">
                          {eventTypeOptions.map((option) => (
                            <ListBox.Item
                              key={option.value}
                              id={option.value}
                              textValue={option.label}
                            >
                              {option.label}
                              <ListBox.ItemIndicator />
                            </ListBox.Item>
                          ))}
                        </ListBox>
                      </Select.Popover>
                    </Select>

                    <Select
                      value={ruleForm.delivery_mode}
                      onChange={(value) =>
                        setRuleForm((current) => ({
                          ...current,
                          delivery_mode: String(value) as 'immediate' | 'digest',
                        }))
                      }
                      variant="secondary"
                    >
                      <Select.Trigger className={fieldSelectTriggerClassName}>
                        <span className="truncate">
                          {deliveryModeLabels[ruleForm.delivery_mode]}
                        </span>
                        <Select.Indicator />
                      </Select.Trigger>
                      <Select.Popover>
                        <ListBox>
                          <ListBox.Item id="immediate" textValue="Immediate">
                            Immediate
                            <ListBox.ItemIndicator />
                          </ListBox.Item>
                          <ListBox.Item id="digest" textValue="Summary">
                            Summary
                            <ListBox.ItemIndicator />
                          </ListBox.Item>
                        </ListBox>
                      </Select.Popover>
                    </Select>
                  </div>

                  {ruleForm.delivery_mode === 'digest' ? (
                    <FormField
                      label="Summary window (minutes)"
                      value={ruleForm.digest_window_minutes}
                      onChange={(event) =>
                        setRuleForm((current) => ({
                          ...current,
                          digest_window_minutes: event.target.value,
                        }))
                      }
                      placeholder="15"
                      required
                    />
                  ) : null}

                  <Select
                    value={ruleForm.op}
                    onChange={(value) =>
                      setRuleForm((current) => ({ ...current, op: String(value) as 'all' | 'any' }))
                    }
                    variant="secondary"
                  >
                    <Select.Trigger className={fieldSelectTriggerClassName}>
                      <span className="truncate">{groupOpLabels[ruleForm.op]}</span>
                      <Select.Indicator />
                    </Select.Trigger>
                    <Select.Popover>
                      <ListBox>
                        <ListBox.Item id="all" textValue="Match all conditions">
                          Match all conditions
                          <ListBox.ItemIndicator />
                        </ListBox.Item>
                        <ListBox.Item id="any" textValue="Match any condition">
                          Match any condition
                          <ListBox.ItemIndicator />
                        </ListBox.Item>
                      </ListBox>
                    </Select.Popover>
                  </Select>

                  <div className="space-y-2">
                    <div>
                      <p className="text-sm font-medium">Conditions</p>
                      <p className="text-xs text-muted-foreground">
                        Choose known values from guided lists. Resource fields search values visible
                        in this scope, while pattern operators can accept a custom value.
                      </p>
                    </div>
                  </div>

                  <div className="space-y-3">
                    {ruleForm.conditions.map((condition, index) => (
                      <Card key={condition.id} variant="secondary">
                        <Card.Content className="grid gap-3 lg:grid-cols-[1.1fr_1fr_minmax(14rem,1.5fr)_auto]">
                          <Select
                            value={condition.field}
                            onChange={(value) =>
                              setRuleForm((current) => ({
                                ...current,
                                conditions: current.conditions.map((item, itemIndex) => {
                                  if (itemIndex !== index) return item;
                                  const nextField = String(value);
                                  const nextOperator = getDefaultOperator(nextField);
                                  return {
                                    ...item,
                                    field: nextField,
                                    operator: nextOperator,
                                    value: normalizeConditionValue(
                                      nextOperator,
                                      getDefaultConditionValue(nextField)
                                    ),
                                  };
                                }),
                              }))
                            }
                            variant="primary"
                          >
                            <Select.Trigger className={fieldSelectTriggerClassName}>
                              <span className="truncate">
                                {(conditionFieldNames[condition.field] ?? condition.field) ||
                                  'Select field'}
                              </span>
                              <Select.Indicator />
                            </Select.Trigger>
                            <Select.Popover>
                              <ListBox>
                                {conditionFieldOptions.map((field) => (
                                  <ListBox.Item
                                    key={field}
                                    id={field}
                                    textValue={conditionFieldLabels[field]}
                                  >
                                    {conditionFieldLabels[field]}
                                    <ListBox.ItemIndicator />
                                  </ListBox.Item>
                                ))}
                              </ListBox>
                            </Select.Popover>
                          </Select>

                          <Select
                            value={condition.operator}
                            onChange={(value) =>
                              setRuleForm((current) => ({
                                ...current,
                                conditions: current.conditions.map((item, itemIndex) =>
                                  itemIndex === index
                                    ? {
                                        ...item,
                                        operator: String(value),
                                        value: normalizeConditionValue(String(value), item.value),
                                      }
                                    : item
                                ),
                              }))
                            }
                            variant="primary"
                          >
                            <Select.Trigger className={fieldSelectTriggerClassName}>
                              <span className="truncate">
                                {(operatorNames[condition.operator] ?? condition.operator) ||
                                  'Select operator'}
                              </span>
                              <Select.Indicator />
                            </Select.Trigger>
                            <Select.Popover>
                              <ListBox>
                                {getOperatorOptions(condition.field, condition.operator).map(
                                  (operator) => (
                                    <ListBox.Item
                                      key={operator}
                                      id={operator}
                                      textValue={operatorLabels[operator]}
                                    >
                                      {operatorLabels[operator]}
                                      <ListBox.ItemIndicator />
                                    </ListBox.Item>
                                  )
                                )}
                              </ListBox>
                            </Select.Popover>
                          </Select>

                          <ConditionValueControl
                            key={`${condition.id}-${condition.field}`}
                            field={condition.field}
                            operator={condition.operator}
                            value={condition.value}
                            options={conditionOptions[condition.field] ?? []}
                            isLoading={conditionOptionLoading[condition.field] ?? false}
                            onLookup={
                              conditionLookupHandlers[condition.field] ?? noopConditionLookup
                            }
                            onChange={(value) =>
                              setRuleForm((current) => ({
                                ...current,
                                conditions: current.conditions.map((item, itemIndex) =>
                                  itemIndex === index ? { ...item, value } : item
                                ),
                              }))
                            }
                          />

                          <div className="flex items-center justify-end">
                            <Button
                              variant="danger-soft"
                              size="sm"
                              onPress={() =>
                                setRuleForm((current) => ({
                                  ...current,
                                  conditions: current.conditions.filter(
                                    (item) => item.id !== condition.id
                                  ),
                                }))
                              }
                              isDisabled={ruleForm.conditions.length === 1}
                            >
                              <Delete01Icon size={14} />
                            </Button>
                          </div>
                        </Card.Content>
                      </Card>
                    ))}

                    <Button
                      variant="secondary"
                      onPress={() =>
                        setRuleForm((current) => ({
                          ...current,
                          conditions: [...current.conditions, createCondition()],
                        }))
                      }
                    >
                      <Add01Icon size={14} />
                      Add condition
                    </Button>
                  </div>
                </form>
              </DetailSheet.Body>
              <DetailSheet.Footer>
                <Button variant="secondary" onPress={ruleModal.close}>
                  Cancel
                </Button>
                <Button type="submit" form="notification-rule-form">
                  Save rule
                </Button>
              </DetailSheet.Footer>
            </DetailSheet.Dialog>
          </DetailSheet.Container>
        </DetailSheet.Backdrop>
      </DetailSheet>

      {confirmDialog}
    </div>
  );
}
