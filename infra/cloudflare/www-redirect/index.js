export default {
  fetch(request) {
    const url = new URL(request.url);
    url.protocol = "https:";
    url.host = "nojv.tw";
    return Response.redirect(url.toString(), 301);
  },
};
