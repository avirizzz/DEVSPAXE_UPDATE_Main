import { createContext, useContext } from 'react';

// Read-only state for diagram renderers: cells render as text and edit controls disappear.
export const DiagramContext = createContext({ readOnly: false });

export const useDiagram = () => useContext(DiagramContext);
