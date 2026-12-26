export function RouteError() {
  return <main className="boot">
    <section className="empty" role="alert">
      <h1>Không thể tải trang</h1>
      <p>Ứng dụng vừa cập nhật hoặc kết nối bị gián đoạn. Tải lại trang để tiếp tục.</p>
      <div className="row-actions" style={{ justifyContent: "center" }}>
        <button className="button" onClick={() => window.location.reload()}>Tải lại trang</button>
        <a className="button secondary" href="/">Về tổng quan</a>
      </div>
    </section>
  </main>;
}
