import { loadNaturalLaw } from "@/law/load";
import HoloView from "./HoloView";
import { siteOrigin } from "./site";

// Natural law is read from LAWS/natural/*.md when this page is built.
export default function Home() {
  const law = loadNaturalLaw();
  return <HoloView law={law} origin={siteOrigin()} />;
}
