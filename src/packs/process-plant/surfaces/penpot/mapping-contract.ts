export const penpotLeitbildMappingContract = {
  annotationKeys: {
    surfacePattern: 'LB|surface|id=<surface-id>|library=<design-library-id>|version=<artifact-version>',
    widgetPattern: 'LB|widget|id=<widget-id>|type=<widget-type>|component=<component-id[,component-id...]>',
    pathPattern: 'LB|path|id=<path-id>|from=<widget-id>.<port>|to=<widget-id>.<port>|connection=<connection-id>',
    portLayerPattern: 'port/<name>',
    bindLayerPattern: 'bind/<key>',
    componentId: 'leitbild.componentId',
    connectionId: 'leitbild.connectionId',
    variablePath: 'leitbild.variablePath',
    region: 'leitbild.region',
    role: 'leitbild.role',
  },
  rules: {
    simulationOwnsSemantics: true,
    rejectUnknownSimulationReferences: true,
    rejectUnknownRegions: true,
    disallowSilentFallbacks: true,
    designLibraryIsVisualOnly: true,
  },
} as const
