#!/usr/bin/env bash
#
# TLS 证书到期巡检：读取站点证书的到期时间，算出剩余天数并按阈值给退出码，供 cron 或 CI 调用。
#
# 为什么需要它：T38 原来把「证书自动续签确认」列为待人类签字项，但这件事本质可验证——
# 定期跑一次就能确认续签是否真的生效，比一次性签字更可靠。
#
# 用法：
#   scripts/check_tls_expiry.sh                     # 默认检查 ragbase.odopen.top:443
#   HOST=example.com PORT=443 scripts/check_tls_expiry.sh
#
# 退出码：0 = 剩余 >30 天；2 = 剩余 ≤30 天（该检查续签）；3 = 剩余 ≤7 天（立即处理）；1 = 读取失败
set -euo pipefail

HOST="${HOST:-ragbase.odopen.top}"
PORT="${PORT:-443}"
WARN_DAYS="${WARN_DAYS:-30}"
CRIT_DAYS="${CRIT_DAYS:-7}"

end_date="$(echo | openssl s_client -servername "$HOST" -connect "$HOST:$PORT" 2>/dev/null \
  | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)"
[[ -n "$end_date" ]] || { echo "cert-check: 无法读取 $HOST:$PORT 的证书（连接或解析失败）"; exit 1; }

end_epoch="$(date -d "$end_date" +%s 2>/dev/null || date -j -f "%b %d %T %Y %Z" "$end_date" +%s)"
now_epoch="$(date +%s)"
days=$(( (end_epoch - now_epoch) / 86400 ))

subject="$(echo | openssl s_client -servername "$HOST" -connect "$HOST:$PORT" 2>/dev/null \
  | openssl x509 -noout -subject 2>/dev/null | sed 's/^subject=//')"

echo "cert-check: host=$HOST:$PORT subject=$subject expires=$end_date days_left=$days"

if (( days <= CRIT_DAYS )); then
  echo "cert-check: 严重，剩余 ${days} 天，立即续签并复核"
  exit 3
elif (( days <= WARN_DAYS )); then
  echo "cert-check: 警告，剩余 ${days} 天，检查续签是否生效"
  exit 2
fi
echo "cert-check: 正常，剩余 ${days} 天"
exit 0
