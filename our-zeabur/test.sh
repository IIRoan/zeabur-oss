#!/bin/bash
# Changes an official Zeabur to ours, the way K3s does it in the cluster. For a disposable machine with K3s and Helm, as root:
#   test.sh <official version before> <version> <our image, already in containerd>
set -euo pipefail
before=$1 version=$2 image=$3
export KUBECONFIG=/etc/rancher/k3s/k3s.yaml
kubectl() { k3s kubectl "$@"; }

values="image: {repository: ${image%:*}, tag: ${image##*:}, digest: \"\"}
identity: {enabled: false}
telemetry: {enabled: false}
publicUrl: https://zeabur.example.com
issuer: {url: https://login.example.com, clientSecret: {existingSecret: zeabur-oidc}}
planKey: {existingSecret: zeabur-plan-key}"

kubectl create namespace zeabur
kubectl -n zeabur create secret generic zeabur-oidc --from-literal=client-secret="$(openssl rand -hex 32)"
kubectl -n zeabur create secret generic zeabur-plan-key --from-literal=plan-key="$(openssl rand -hex 32)"
grep -v ^image: <<<"$values" | helm install zeabur oci://ghcr.io/zeabur-oss/charts/zeabur --version "$before" -n zeabur -f - --wait --timeout 5m >/dev/null
echo "before: $(kubectl -n zeabur get deployment zeabur -o jsonpath='{.spec.template.spec.containers[0].image}')"

SECONDS=0
kubectl apply -f - <<EOF
apiVersion: helm.cattle.io/v1
kind: HelmChart
metadata:
  name: zeabur
  namespace: kube-system
spec:
  chart: oci://ghcr.io/zeabur-oss/charts/zeabur
  version: $version
  targetNamespace: zeabur
  failurePolicy: abort
  valuesContent: |-
$(sed 's/^/    /' <<<"$values")
EOF
until [ "$(kubectl -n zeabur get deployment zeabur -o jsonpath='{.spec.template.spec.containers[0].image} {.status.updatedReplicas} {.status.availableReplicas}')" = "$image 1 1" ]; do
  [ "$SECONDS" -lt 300 ] || { kubectl -n kube-system logs job/helm-install-zeabur --tail=30; kubectl -n zeabur get pods; exit 1; }
  sleep 1
done
echo "ours runs after ${SECONDS}s"
helm -n zeabur history zeabur
[ "$(helm -n zeabur history zeabur -o json | grep -o '"revision"' | wc -l)" = 2 ]

# the interface which the server delivers has our page. It answers only for its public address
address=$(kubectl -n zeabur get service zeabur -o jsonpath='{.spec.clusterIP}:{.spec.ports[0].port}')
# right after the update its Service can still refuse a connection
get() { curl -sSf --retry 15 --retry-connrefused --retry-delay 1 --compressed --connect-to "zeabur.example.com:80:$address" "http://zeabur.example.com/$1"; }
work=$(mktemp -d)
get "" >"$work/all"
for _ in 1 2 3 4; do
  grep -aoE '[A-Za-z0-9_-]+-[A-Za-z0-9_-]{8}\.js' "$work/all" | sort -u | while read -r file; do
    [ -f "$work/$file" ] || get "assets/$file" >"$work/$file" 2>/dev/null || true
  done
  cat "$work"/*.js >"$work/all"
  if grep -aq 'Update with an agent' "$work/all"; then echo "our page is a part of the interface"; exit 0; fi
done
echo "our page is not a part of the interface" >&2
exit 1
