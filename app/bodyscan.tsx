import { useRouter } from "expo-router";
import BodyScanScreen from "../components/BodyScanScreen";

export default function BodyScanRoute() {
  const router = useRouter();
  return <BodyScanScreen onBack={() => router.back()} />;
}
