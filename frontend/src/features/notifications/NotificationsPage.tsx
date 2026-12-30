import { useFilterList } from "../../shared/ui/ListFilters";
import { useEffect, useState } from "react";
import { Link, useOutletContext } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { api } from "../../shared/api/client";
import type { List, Notification } from "../../shared/types";
import { date } from "../../shared/lib/format";
import { Empty, ErrorBox, Loading, PageTitle, Pagination } from "../../shared/ui/components";
import { useAction } from "../../shared/hooks/useAction";
import { NotificationIcon, notificationPath } from "./NotificationBell";

export function NotificationsPage() {
  const refreshNotifications = useOutletContext<(() => void) | undefined>();
  const [page, setPage] = useState(1),
    { data, error, loading, reload, filters } = useFilterList<List<Notification>>(
      "/notifications?page=" + page, [["title body","Nội dung"],["is_read","Trạng thái đọc",{true:"Đã đọc",false:"Chưa đọc"}],["job_status","Trạng thái tác vụ",{QUEUED:"Đang chờ",RUNNING:"Đang xử lý",SUCCEEDED:"Hoàn tất",FAILED:"Thất bại",CANCELED:"Đã hủy"}],["created_at","Ngày tạo","date"]], () => setPage(1)),
    action = useAction();
  useEffect(() => {
    window.addEventListener("notifications-updated", reload);
    return () => window.removeEventListener("notifications-updated", reload);
  }, [reload]);
  return (
    <>
      <PageTitle
        title="Thông báo"
        subtitle="Theo dõi cập nhật và kết quả xử lý trong không gian của bạn."
      />
      {filters}
      {error ? (
        <ErrorBox error={error} retry={reload} />
      ) : loading ? (
        <Loading />
      ) : !data?.items.length ? (
        <div className="card">
          <Empty
            title="Bạn đã cập nhật mọi thứ"
            description="Thông báo mới sẽ xuất hiện tại đây."
          />
          {page > 1 && <Pagination page={page} total={data?.total ?? 0} onChange={setPage} />}
        </div>
      ) : (
        <div className="card notifications-list">
          {data.items.map((item) => (
            <article
              className={"notification-item " + (!item.is_read ? "unread" : "")}
              key={item.notification_id}
            >
              <NotificationIcon item={item} />
              <div>
                <h3>{item.title}</h3>
                <p>{item.body}</p>
                <small>{date(item.created_at)}</small>
                <div className="row-actions">
                  {item.project_id && (
                    <Link
                      to={notificationPath(item)}
                      className="text-link"
                    >
                      {item.job_id ? "Mở tác vụ" : "Mở dự án"}
                      <ArrowRight size={15} />
                    </Link>
                  )}
                  {!item.is_read && (
                    <button
                      className="text-button"
                      disabled={action.busy}
                      onClick={() =>
                        action.run(async () => {
                          await api.request(
                            "/notifications/" + item.notification_id,
                            { method: "PATCH", body: { is_read: true } },
                          );
                          reload();
                          refreshNotifications?.();
                        })
                      }
                    >
                      Đánh dấu đã đọc
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))}
          <Pagination page={page} total={data.total} onChange={setPage} />
        </div>
      )}
    </>
  );
}
