import LoginRoleSelector from "../components/LoginRoleSelector";
import BlockedNotice from "./BlockedNotice";

export default function LoginSelector() {
  return (
    <>
      <BlockedNotice />
      <LoginRoleSelector />
    </>
  );
}
