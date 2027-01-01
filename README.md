# personal-remote-work
This is a project like Team Viewer or Help Wire but built for myself. I wanted to have my own perfect setup to control my PC how I want. The project is written in NodeJS for the backend, and my own custom Vanilla JS state management for the frontend. The AI understands my custom state management by reading the documentation in "./useValueDocumentation.md". This project was written with the help of QWEN 4 - 35B local model on my 16GB GPU.

#requirements
1. Linux PC with x11 desktop (I used Linux Mint)
2. Android phone (or iphone probably, but I didn't test it)

# installation guide for controlling Linux Mint PC via Android Phone

1. Install tailscale on Linux PC
curl -fsSL https://tailscale.com/install.sh | sh

2. Start tailscale on Linux
sudo tailscale up

3. go to website displayed by the previous command

4. get your tailscale ip with the following command
tailscale ip -4

5. download "tailscale" on android and connect with the same username as with the desktop, and enable the connection

6. check status on PC
tailscale status

7. run `echo $XDG_SESSION_TYPE`. It should return x11.

8. You need NodeJS 22 or higher. Check with "node -v" and update if needed.

9. Install packages (to share desktop and display notifications)
sudo apt update
sudo apt install tigervnc-scraping-server libnotify-bin

10. run the following:
npm ci --ignore-scripts

11. npm install concurrently

# How to launch the project and connect
1. run the following command:
npm start

2. enter your sudo password (needed for tailscale)

3. use your phone to visit the displayed url

4. on your phone, enter the password or navigate to use the 12 digit code displayed by your terminal

# .env file variables

- MINT_PASSWORD=your_password //default password to connect
- MINT_RIGHT_CLICK_HOLD=0.6 //floating number for the number of seconds for "tap and hold" for a right click.
- MINT_CURSOR_SIZE=32 //cursor vertical size on the desktop


