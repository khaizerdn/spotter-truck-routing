from django.urls import include, path, re_path

from routing.views import spa

urlpatterns = [
    path("api/", include("routing.urls")),
    # Any other path is a page of the React app (served from the build).
    re_path(r"^(?!api/).*$", spa, name="spa"),
]
