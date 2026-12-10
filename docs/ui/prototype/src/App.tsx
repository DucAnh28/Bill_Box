import React, { useEffect, useState } from 'react';
import { A2uiSurface, type ReactCatalogComponent } from '@a2ui/react';
import type { SurfaceModel } from '@a2ui/web_core';
import { BILLBOX_SURFACE_ID, createBillBoxController } from './a2ui/controller';

export default function App() {
  const [controller] = useState(() => createBillBoxController());
  const [surface, setSurface] = useState<SurfaceModel<ReactCatalogComponent> | undefined>(() =>
    controller.processor.getSurface(BILLBOX_SURFACE_ID),
  );

  useEffect(() => {
    const sync = () => {
      setSurface(controller.processor.getSurface(BILLBOX_SURFACE_ID));
    };
    const subCreate = controller.processor.onSurfaceCreated(sync);
    const subDelete = controller.processor.onSurfaceDeleted(sync);
    sync();

    return () => {
      subCreate.unsubscribe();
      subDelete.unsubscribe();
      controller.dispose();
    };
  }, [controller]);

  if (!surface) {
    return <div className="bb-boot">Đang khởi tạo BillBox A2UI Surface...</div>;
  }

  return <A2uiSurface surface={surface} />;
}
