#!/bin/sh
# One-time setup of a fresh Ubuntu server (AWS EC2) for Shadow Agent.
# Run ON THE SERVER:  sh server-setup.sh
# Installs Docker, adds 2 GB of swap (the worker's headless Chrome needs headroom) and keeps the system patched.
set -e

if ! command -v docker >/dev/null 2>&1; then
  echo "== Installing Docker"
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER"
fi

if [ ! -f /swapfile ]; then
  echo "== Adding 2 GB swap"
  sudo fallocate -l 2G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

echo "== Installing all pending security updates now"
sudo apt-get update -y
sudo DEBIAN_FRONTEND=noninteractive apt-get -y -o Dpkg::Options::="--force-confold" upgrade

echo "== Automatic security updates from now on"
sudo apt-get install -y unattended-upgrades
sudo dpkg-reconfigure -f noninteractive unattended-upgrades

echo "== SSH hardening: keys only, no root login, ban repeated failures"
sudo tee /etc/ssh/sshd_config.d/99-shadow.conf >/dev/null <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
MaxAuthTries 3
EOF
sudo systemctl reload ssh || sudo systemctl reload sshd
sudo apt-get install -y fail2ban
sudo tee /etc/fail2ban/jail.d/sshd.local >/dev/null <<'EOF'
[sshd]
enabled = true
maxretry = 5
findtime = 10m
bantime = 1h
EOF
sudo systemctl enable --now fail2ban
sudo systemctl restart fail2ban

# Docker restarts the containers after a reboot (restart: always), so nothing else is needed.
sudo systemctl enable docker

echo
echo "Done. Log out and back in once (so 'docker' works without sudo), then run deploy.sh from your PC."
