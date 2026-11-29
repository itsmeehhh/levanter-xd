FROM quay.io/lyfe00011/md:beta
WORKDIR /root/LyFE/
COPY . .
RUN git init && git config user.name "itsmeehhh" && git config user.email "itsmeehhh@users.noreply.github.com" && git add -A && git commit -m "levanter-xd" --allow-empty
RUN yarn install
CMD ["npm", "start"]
