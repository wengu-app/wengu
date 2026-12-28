export type ArtifactContextMode="review"|"preview"|"verify";
export type ArtifactPhase="question"|"reveal";
export type ArtifactTheme="dark"|"light";
export const SHORTCUT_KEYS=["Space","Enter","Digit1","Digit2","Digit3","Digit4","KeyR","KeyE","KeyZ"] as const;
export type ShortcutKey=typeof SHORTCUT_KEYS[number];
export interface ReviewResult {
  outcome:"correct"|"incorrect"|"completed";
  autoRate?:boolean;
  score?:number;
  detail?:string;
  response?:unknown;
}
export interface ArtifactState {
  context:ArtifactContextMode;
  phase:ArtifactPhase;
  theme:ArtifactTheme;
  seed:string;
  props:Record<string,unknown>;
  note:{front:string;back:string;ord:number;tags:string[]};
}
export interface WenguArtifactBridge extends Readonly<ArtifactState>{
  readonly apiVersion:2;
  random():number;
  onPhaseChange(callback:(phase:ArtifactPhase)=>void):()=>void;
  onThemeChange(callback:(theme:ArtifactTheme)=>void):()=>void;
  hasAsset(name:string):boolean;
  assetUrl(name:string):string|null;
  assetBytes(name:string):Promise<ArrayBuffer>;
  setHeight(px:number):void;
  requestReveal():void;
  reportInteraction(result:ReviewResult):void;
}
export interface LibraryBundle {id:string;version:string; modules:Record<string,string>;styles?:string[]}
export interface Artifact extends ArtifactState {
  html:string;
  assets?:Record<string,Blob|ArrayBuffer>;
  libraries?:LibraryBundle[];
  capabilities?:{preferredHeight?:number;capturesKeys?:string[];autoRate?:boolean};
  themeTokens?:Record<string,string>;
}
declare global {interface Window {readonly wengu:WenguArtifactBridge}}
