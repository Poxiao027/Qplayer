export {};

declare global {
  interface Window {
    electronAPI: {
      openFile: () => Promise<string[] | null>;
      openSubtitle: () => Promise<string[] | null>;
      openDirectory: () => Promise<string[] | null>;
      readTextFile: (filePath: string) => Promise<string | null>;
      getFileInfo: (filePath: string) => Promise<{
        name: string;
        path: string;
        size: number;
        ext: string;
      } | null>;
      minimizeWindow: () => Promise<void>;
      maximizeWindow: () => Promise<void>;
      closeWindow: () => Promise<void>;
      isMaximized: () => Promise<boolean>;
      openExternal: (url: string) => Promise<void>;
      onMenuEvent: (channel: string, callback: (...args: any[]) => void) => () => void;
    };
  }
}

declare module '*.css' {
  const content: Record<string, string>;
  export default content;
}

declare module '*.png';
declare module '*.svg';
declare module '*.jpg';
declare module '*.jpeg';
