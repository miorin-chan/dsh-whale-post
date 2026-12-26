/** Structural runtime bridge to optional `sidebarActivityHub` v1 via `@miorin/dsh-activity-bus`. */

import {
  ACTIVITY_HUB_SERVICE,
  createActivityHubBridge,
  isReadableSource,
  supportsActivityFeed,
  type ActivityFeedHubV1,
  type ActivityFeedSnapshot as BusActivityFeedSnapshot,
  type ActivityHubBridge,
  type ActivityHubConnection,
  type ActivityHubConnectionStatus,
  type ActivityItem as BusActivityItem,
  type ActivityRow as BusActivityRow,
  type ActivityTone,
  type ReadableSource,
} from '@miorin/dsh-activity-bus'

export {
  ACTIVITY_HUB_SERVICE,
  isReadableSource as isReadable,
  supportsActivityFeed as isCompatibleHub,
  type ActivityFeedHubV1 as CompatibleActivityHub,
  type ActivityHubConnectionStatus as HubStatus,
  type ActivityTone,
  type ReadableSource,
}

export type HubConnection = ActivityHubConnection<ActivityFeedHubV1>
export type HubBridge = ActivityHubBridge<ActivityFeedHubV1>

export interface ActivityItem extends BusActivityItem {
  readonly navigation?: boolean
}

export interface ActivityRow extends Omit<BusActivityRow, 'item'> {
  readonly item: ActivityItem
}

export interface ActivityFeedSnapshot extends Omit<BusActivityFeedSnapshot, 'rows'> {
  readonly rows: readonly ActivityRow[]
}

export function createHubBridge(): HubBridge {
  return createActivityHubBridge(supportsActivityFeed)
}
