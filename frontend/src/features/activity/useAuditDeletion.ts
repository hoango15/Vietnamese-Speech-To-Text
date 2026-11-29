import { api } from "../../shared/api/client";
import { useAction } from "../../shared/hooks/useAction";

export function useAuditDeletion(reload: () => void) {
  const action = useAction();
  const remove = (id?: string, filters?: URLSearchParams) => {
    if (action.busy || !window.confirm(id
      ? "Xóa nhật ký này? Thao tác không thể hoàn tác."
      : "Xóa tất cả nhật ký bạn có quyền xóa khớp bộ lọc trên mọi trang? Thao tác không thể hoàn tác.")) return;
    const query = new URLSearchParams();
    for (const key of ["q", "entity", "action"]) {
      const value = filters?.get(key);
      if (value) query.set(key, value);
    }
    const path = id ? `/audit-logs/${encodeURIComponent(id)}` : `/audit-logs${query.size ? "?" + query : ""}`;
    return action.run(async () => {
      await api.request(path, { method: "DELETE" });
      reload();
    }, "Đã xóa nhật ký.");
  };
  return { busy: action.busy, remove };
}
