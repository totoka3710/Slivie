declare module '*?raw' {
  const content: string;
  export default content;
}

declare module 'ffprobe-static' {
  const ffprobeStatic: { path: string };
  export default ffprobeStatic;
}
