import { createContext, useContext, type ReactNode } from 'react';
import { A2uiSurface, createComponentImplementation } from '@a2ui/react';
import { Catalog, MessageProcessor } from '@a2ui/web_core';
import { z } from 'zod';

const panelId = z.enum(['profile', 'biometric', 'reminder', 'categories', 'ai', 'connection', 'updates', 'administration', 'logout', 'admin']);
type PanelId = z.infer<typeof panelId>;
type Panels = Partial<Record<PanelId, ReactNode>>;
const PanelsContext = createContext<Panels>({});

const layout = createComponentImplementation({
  name: 'SettingsLayout',
  schema: z.object({ sections: z.array(panelId) }),
}, ({ props }) => {
  const panels = useContext(PanelsContext);
  return <div className="settings-page">{props.sections.map(id => panels[id] && <div key={id}>{panels[id]}</div>)}</div>;
});

const catalog = new Catalog('https://billbox.local/catalog/settings/v1', '1.0', [layout], []);
const processor = new MessageProcessor([catalog]);
const screens = {
  personal: ['profile', 'biometric', 'reminder', 'categories', 'ai', 'connection', 'updates', 'administration', 'logout'],
  admin: ['admin'],
} satisfies Record<string, PanelId[]>;

for (const [surfaceId, sections] of Object.entries(screens)) {
  processor.processMessages([
    { version: '1.0', createSurface: { surfaceId, catalogId: catalog.id } },
    { version: '1.0', updateComponents: { surfaceId, components: [{ id: 'root', component: 'SettingsLayout', sections }] } },
  ]);
}

export function SettingsSurface({ view, panels }: { view: keyof typeof screens; panels: Panels }) {
  const surface = processor.model.surfacesMap.get(view);
  if (!surface) throw new Error('Settings surface is unavailable');
  return <PanelsContext.Provider value={panels}><A2uiSurface key={view} surface={surface} /></PanelsContext.Provider>;
}
