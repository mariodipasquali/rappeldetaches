#!/bin/bash
# =============================================================================
# Installation de l'application "Rappel de taches" sur un VPS Debian/Ubuntu
# disposant deja de nginx (cas du serveur avec "Compte bancaire" et "Mots de
# passe" installes). L'application tourne en service systemd local (port 3010,
# jamais expose) et nginx la sert en HTTPS sur le port 443, distinguee des
# autres applications par le nom de domaine DuckDNS (SNI).
#
#   - dossier unique /opt/rappel-taches (code, base SQLite, .env)
#   - service systemd "rappel-taches" (port 3010, demarrage auto)
#   - nginx : HTTPS sur le port 443 pour <sous-domaine>.duckdns.org
#   - certificat : Let's Encrypt via DuckDNS (recommande, requis pour les
#     notifications push sur iPhone) ou auto-signe en secours
#
# Prerequis : un sous-domaine DuckDNS (ex: rappelxyz.duckdns.org) pointant
# vers l'IP du VPS. DuckDNS permet d'en creer plusieurs gratuitement
# (jusqu'a 5 par compte) : creez-en un dedie a cette application.
#
# Usage :  sudo bash install.sh
# =============================================================================
set -euo pipefail

APPLI_DIR=/opt/rappel-taches
APP_PORT=3010
CERT_DIR=/etc/nginx/ssl
CERTBOT_VENV=/opt/certbot-duckdns
SRC_DIR="$(cd "$(dirname "$0")/.." && pwd)"

[ "$(id -u)" -eq 0 ] || { echo "A lancer en root : sudo bash install.sh"; exit 1; }
[ -f "$SRC_DIR/server.js" ] || { echo "Introuvable : $SRC_DIR/server.js (lancez le script depuis deploy/ du depot complet)"; exit 1; }

echo "== 1/6  Paquets =="
apt-get update -qq
apt-get install -y -qq curl ca-certificates nginx openssl python3 python3-venv > /dev/null

if ! command -v node > /dev/null 2>&1 || [ "$(node -p 'parseInt(process.versions.node)')" -lt 18 ]; then
    echo "   installation de Node.js 20 (NodeSource)..."
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash - > /dev/null
    apt-get install -y -qq nodejs > /dev/null
fi
echo "   node $(node -v)"

echo "== 2/6  Questions =="
read -rp "Sous-domaine DuckDNS complet (ex: rappelxyz.duckdns.org) : " DOMAINE
[ -n "$DOMAINE" ] || { echo "!! domaine requis"; exit 1; }
read -rsp "Mot de passe d'acces a l'application (vide = pas de verrou) : " MOT_DE_PASSE
echo

echo "== 3/6  Application dans $APPLI_DIR =="
mkdir -p "$APPLI_DIR"
cp "$SRC_DIR/server.js" "$SRC_DIR/db.js" "$SRC_DIR/package.json" "$SRC_DIR/package-lock.json" "$APPLI_DIR/"
rm -rf "$APPLI_DIR/public"
cp -r "$SRC_DIR/public" "$APPLI_DIR/"
cat > "$APPLI_DIR/.env" <<EOF
PORT=$APP_PORT
DATA_DIR=$APPLI_DIR/data
APP_PASSWORD=$MOT_DE_PASSE
EOF
( cd "$APPLI_DIR" && npm ci --omit=dev > /dev/null 2>&1 )
chown -R www-data:www-data "$APPLI_DIR"
chmod 640 "$APPLI_DIR/.env"

echo "== 4/6  Service systemd (port $APP_PORT) =="
sed -e "s|__APPLI_DIR__|$APPLI_DIR|g" "$SRC_DIR/deploy/rappel-taches.service" > /etc/systemd/system/rappel-taches.service
systemctl daemon-reload
systemctl enable --now rappel-taches.service
sleep 1
curl -fsS "http://127.0.0.1:$APP_PORT/api/auth" > /dev/null || { echo "!! l'application ne repond pas sur 127.0.0.1:$APP_PORT"; exit 1; }
echo "   application demarree sur 127.0.0.1:$APP_PORT (invisible d'Internet)"

echo "== 5/6  Certificat =="
CRT="$CERT_DIR/rappel_taches.crt"
KEY="$CERT_DIR/rappel_taches.key"
if [ -f "/etc/letsencrypt/live/$DOMAINE/fullchain.pem" ]; then
    echo "   certificat Let's Encrypt existant reutilise"
    CRT="/etc/letsencrypt/live/$DOMAINE/fullchain.pem"
    KEY="/etc/letsencrypt/live/$DOMAINE/privkey.pem"
else
    read -rp "Obtenir un certificat Let's Encrypt via DuckDNS (recommande) ? (O/n) " REP
    if [ "${REP:-O}" != "n" ] && [ "${REP:-O}" != "N" ]; then
        read -rsp "Token DuckDNS (duckdns.org, onglet account) : " DUCK_TOKEN
        echo
        [ -n "$DUCK_TOKEN" ] || { echo "!! token requis"; exit 1; }
        python3 -m venv "$CERTBOT_VENV"
        "$CERTBOT_VENV/bin/pip" install -q certbot certbot-dns-duckdns
        printf 'dns_duckdns_token = %s\n' "$DUCK_TOKEN" > /root/duckdns.ini
        chmod 600 /root/duckdns.ini
        if "$CERTBOT_VENV/bin/certbot" certonly --authenticator dns-duckdns \
                --dns-duckdns-credentials /root/duckdns.ini \
                -d "$DOMAINE" --non-interactive --agree-tos --register-unsafely-without-email; then
            CRT="/etc/letsencrypt/live/$DOMAINE/fullchain.pem"
            KEY="/etc/letsencrypt/live/$DOMAINE/privkey.pem"
            cat > /etc/cron.d/certbot-duckdns <<'CRON'
0 3 * * * root /opt/certbot-duckdns/bin/certbot renew --quiet --deploy-hook "systemctl reload nginx"
CRON
            echo "   certificat Let's Encrypt obtenu (renouvellement auto a 3h du matin)"
        else
            echo "!! echec de Let's Encrypt : un certificat auto-signe sera genere en secours."
            echo "   Les notifications push ne marcheront pas tant que le certificat n'est"
            echo "   pas de confiance (verifiez le token, puis relancez install.sh)."
        fi
    fi
fi
if [ ! -f "$CRT" ]; then
    mkdir -p "$CERT_DIR"
    openssl req -x509 -nodes -newkey rsa:2048 -days 1825 \
        -keyout "$KEY" -out "$CRT" \
        -subj "/CN=$DOMAINE" > /dev/null 2>&1
    echo "   certificat auto-signe genere (avertissement navigateur a la 1re visite)"
fi

echo "== 6/6  nginx (port 443, distingue par le nom de domaine) =="
sed -e "s|__DOMAINE__|$DOMAINE|g" -e "s|__CRT__|$CRT|g" -e "s|__KEY__|$KEY|g" -e "s|__PORT__|$APP_PORT|g" \
    "$SRC_DIR/deploy/nginx-rappel.conf" > /etc/nginx/sites-available/rappel-taches
ln -sf /etc/nginx/sites-available/rappel-taches /etc/nginx/sites-enabled/rappel-taches
nginx -t
systemctl reload nginx

echo
echo "============================================================"
echo " Installation terminee."
echo "   Application : https://$DOMAINE/"
echo "   (l'IP du VPS ouvre toujours l'application Compte bancaire)"
echo "   Service      : systemctl status rappel-taches"
echo "   Donnees      : $APPLI_DIR/data (tasks.db + vapid.json)"
echo "   Notifications: bouton cloche dans l'app, et sur iPhone"
echo "   ajoutez d'abord l'app a l'ecran d'accueil (iOS 16.4+)."
echo "============================================================"
