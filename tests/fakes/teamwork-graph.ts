import type { types as sdk } from '../../node_modules/@forge/teamwork-graph';
import { site } from './site';

export type { types } from '../../node_modules/@forge/teamwork-graph';

export const graph = {
  async setObjects(request: {
    connectionId: string;
    objects: any[];
  }): Promise<sdk.BulkObjectResponse> {
    site.graphObjects.push(request);
    const rejected = request.objects.filter((o) => site.graphRejectIds.includes(o.id));
    const accepted = request.objects.filter((o) => !site.graphRejectIds.includes(o.id));
    return {
      success: true,
      results: {
        accepted: accepted.map((o) => ({ entityType: 'atlassian:work-item', entityId: { id: o.id } })),
        rejected: rejected.map((o) => ({
          key: { entityType: 'atlassian:work-item', entityId: { id: o.id } },
          errors: [{ key: 'url', message: 'rejected by fake' }],
        })),
      },
    };
  },
};
