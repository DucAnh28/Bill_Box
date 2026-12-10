import type { ComponentContext } from '@a2ui/web_core';
import type { ReactCatalogComponent } from '@a2ui/react';
import type { SurfaceModel } from '@a2ui/web_core';

export function emitA2uiAction(
  surface: SurfaceModel<ReactCatalogComponent> | undefined,
  context: ComponentContext,
  name: string,
  payload: Record<string, unknown> = {},
) {
  if (!surface) return;
  void surface.dispatchAction(
    {
      event: {
        name,
        context: payload,
      },
    },
    context.componentModel.id,
  );
}
