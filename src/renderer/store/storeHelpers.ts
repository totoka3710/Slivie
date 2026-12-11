import { ActionPoint, AssetRecord, SlivieProject } from '@shared/schema/project';
import { computeWorldMat2D, Mat2D } from '@shared/math/geometry';

export type { ActionPoint, AssetRecord };

export function computeWorldMat2DFromProject(
  objectId: string,
  project: SlivieProject,
): Mat2D {
  return computeWorldMat2D(objectId, project.objects);
}
